import crypto from 'node:crypto';
import { db, now, tx, loadSecret } from './db.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const placeholders = (arr) => arr.map(() => '?').join(',');

// ---------- users ----------

export const publicUser = (u) => u && { id: u.id, email: u.email, name: u.name, title: u.title, role: u.role };

export const getUser = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
export const getUserByEmail = (email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
export const listUsers = () =>
  db.prepare("SELECT * FROM users WHERE status = 'active' ORDER BY name COLLATE NOCASE").all().map(publicUser);

// New sign-ups wait for an admin unless REQUIRE_APPROVAL=false.
const REQUIRE_APPROVAL = (process.env.REQUIRE_APPROVAL ?? 'true').toLowerCase() !== 'false';
// If set, only this email can claim the first admin account (stops a stranger grabbing it).
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();

const activeAdminCount = () =>
  db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get().n;

const joinGeneral = (userId) => {
  const general = db.prepare("SELECT id FROM channels WHERE name = 'general'").get();
  if (general) addMember(general.id, userId);
};

/** The first account becomes an active admin; later ones are pending until approved. */
export function createUser({ email, name, passwordHash }) {
  return tx(() => {
    const firstAdmin = activeAdminCount() === 0 && (!ADMIN_EMAIL || email.toLowerCase() === ADMIN_EMAIL);
    const role = firstAdmin ? 'admin' : 'member';
    const status = firstAdmin || !REQUIRE_APPROVAL ? 'active' : 'pending';
    const { lastInsertRowid } = db
      .prepare('INSERT INTO users (email, name, password_hash, created_at, role, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(email, name, passwordHash, now(), role, status);
    const id = Number(lastInsertRowid);
    if (status === 'active') joinGeneral(id);
    return getUser(id);
  });
}

// ---------- account administration ----------

export const listAccounts = () =>
  db
    .prepare(
      `SELECT id, email, name, title, role, status, created_at AS createdAt FROM users
       ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, name COLLATE NOCASE`
    )
    .all();

export const pendingCount = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'pending'").get().n;

export function setStatus(userId, status) {
  return tx(() => {
    const user = getUser(userId);
    if (!user) throw new HttpError(404, 'User not found');
    if (status !== 'active' && user.role === 'admin' && user.status === 'active' && activeAdminCount() <= 1) {
      throw new HttpError(400, "You can't disable the last admin");
    }
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, userId);
    if (status === 'active') joinGeneral(userId);
    return getUser(userId);
  });
}

export function setRole(userId, role) {
  return tx(() => {
    const user = getUser(userId);
    if (!user) throw new HttpError(404, 'User not found');
    if (role !== 'admin' && user.role === 'admin' && activeAdminCount() <= 1) {
      throw new HttpError(400, 'There must be at least one admin');
    }
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, userId);
    return getUser(userId);
  });
}

/** Reject a sign-up: only pending accounts (which have no messages) can be deleted. */
export function deletePendingUser(userId) {
  const user = getUser(userId);
  if (!user) throw new HttpError(404, 'User not found');
  if (user.status !== 'pending') throw new HttpError(400, 'Only pending sign-ups can be rejected');
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}

export function setPassword(userId, passwordHash) {
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
}

/** Find a user from a search filter like "maria", "mariasantos" or "maria.santos@". */
export function findUserLoose(token) {
  const t = token.toLowerCase().replace(/^@/, '');
  if (!t) return null;
  return db
    .prepare(
      `SELECT * FROM users
       WHERE replace(lower(name), ' ', '') LIKE ? OR lower(name) LIKE ? OR lower(email) LIKE ?
       ORDER BY name LIMIT 1`
    )
    .get(`${t}%`, `${t}%`, `${t}%`);
}

// ---------- channels ----------

export const getChannel = (id) => db.prepare('SELECT * FROM channels WHERE id = ?').get(id);
export const getChannelByName = (name) => db.prepare('SELECT * FROM channels WHERE name = ?').get(name);

export const isMember = (channelId, userId) =>
  !!db.prepare('SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?').get(channelId, userId);

/** Add a member; new members start "caught up" so they don't get a wall of unread. */
export function addMember(channelId, userId) {
  db.prepare(
    `INSERT OR IGNORE INTO channel_members (channel_id, user_id, last_read_id, joined_at)
     VALUES (?, ?, (SELECT COALESCE(MAX(id), 0) FROM messages WHERE channel_id = ?), ?)`
  ).run(channelId, userId, channelId, now());
}

export function removeMember(channelId, userId) {
  db.prepare('DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?').run(channelId, userId);
}

export const channelMemberIds = (channelId) =>
  db.prepare('SELECT user_id FROM channel_members WHERE channel_id = ?').all(channelId).map((r) => r.user_id);

export const userChannelIds = (userId) =>
  db.prepare('SELECT channel_id FROM channel_members WHERE user_id = ?').all(userId).map((r) => r.channel_id);

const CHANNEL_FOR_USER = `
  SELECT c.id, c.name, c.topic, c.is_private AS isPrivate, c.is_dm AS isDm,
    (SELECT COUNT(*) FROM channel_members x WHERE x.channel_id = c.id) AS memberCount,
    CASE WHEN c.is_dm THEN COALESCE(
      (SELECT x.user_id FROM channel_members x WHERE x.channel_id = c.id AND x.user_id <> ? LIMIT 1), ?
    ) END AS dmUserId,
    (SELECT COUNT(*) FROM messages m
       WHERE m.channel_id = c.id AND m.id > cm.last_read_id AND m.user_id <> ?
         AND m.deleted = 0 AND m.parent_id IS NULL) AS unread,
    (SELECT COUNT(*) FROM mentions mn JOIN messages m ON m.id = mn.message_id
       WHERE mn.user_id = ? AND m.channel_id = c.id AND m.id > cm.last_read_id
         AND m.user_id <> ? AND m.deleted = 0) AS mentions
  FROM channels c
  JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?`;

const fmtChannel = (c) => c && { ...c, isPrivate: !!c.isPrivate, isDm: !!c.isDm };
const channelArgs = (userId) => [userId, userId, userId, userId, userId, userId];

export const listChannelsFor = (userId) =>
  db
    .prepare(`${CHANNEL_FOR_USER} ORDER BY c.is_dm, c.name`)
    .all(...channelArgs(userId))
    .map(fmtChannel);

export const getChannelFor = (channelId, userId) =>
  fmtChannel(db.prepare(`${CHANNEL_FOR_USER} WHERE c.id = ?`).get(...channelArgs(userId), channelId));

export const browseChannels = (userId) =>
  db
    .prepare(
      `SELECT c.id, c.name, c.topic,
         (SELECT COUNT(*) FROM channel_members x WHERE x.channel_id = c.id) AS memberCount,
         EXISTS (SELECT 1 FROM channel_members x WHERE x.channel_id = c.id AND x.user_id = ?) AS joined
       FROM channels c WHERE c.is_dm = 0 AND c.is_private = 0 ORDER BY c.name`
    )
    .all(userId)
    .map((c) => ({ ...c, joined: !!c.joined }));

export function createChannel({ name, topic, isPrivate, createdBy }) {
  return tx(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO channels (name, topic, is_private, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, topic, isPrivate ? 1 : 0, createdBy, now());
    const id = Number(lastInsertRowid);
    addMember(id, createdBy);
    return id;
  });
}

export function updateTopic(channelId, topic) {
  db.prepare('UPDATE channels SET topic = ? WHERE id = ?').run(topic, channelId);
}

export function findOrCreateDm(a, b) {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const name = `dm:${lo}:${hi}`;
  const existing = getChannelByName(name);
  if (existing) return { id: existing.id, created: false };
  const id = tx(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO channels (name, is_private, is_dm, created_by, created_at) VALUES (?, 1, 1, ?, ?)')
      .run(name, a, now());
    const cid = Number(lastInsertRowid);
    addMember(cid, lo);
    addMember(cid, hi);
    return cid;
  });
  return { id, created: true };
}

export function markRead(channelId, userId) {
  db.prepare(
    `UPDATE channel_members
       SET last_read_id = (SELECT COALESCE(MAX(id), 0) FROM messages WHERE channel_id = ?)
     WHERE channel_id = ? AND user_id = ?`
  ).run(channelId, channelId, userId);
}

// ---------- files ----------

const SECRET = loadSecret();
const FILE_LINK_DAYS = 2;
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);
export const isInlineType = (mime) => INLINE_TYPES.has(mime);

const signFile = (id, exp) => crypto.createHmac('sha256', SECRET).update(`${id}.${exp}`).digest('base64url');

export function verifyFileLink(id, exp, sig) {
  if (!id || !exp || !sig || Number(exp) < Date.now()) return false;
  const expected = Buffer.from(signFile(id, exp));
  const given = Buffer.from(String(sig));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/** Links expire 1–2 days out, rounded to the day so URLs stay stable (and cacheable) for a while. */
function fileUrl(f) {
  const day = 86400000;
  const exp = (Math.floor(Date.now() / day) + FILE_LINK_DAYS) * day;
  return `/api/files/${f.id}/${encodeURIComponent(f.name)}?exp=${exp}&sig=${signFile(f.id, exp)}`;
}

const fmtFile = (f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, url: fileUrl(f) });

export function createFile({ id, channelId, uploaderId, name, mime, size }) {
  db.prepare(
    'INSERT INTO files (id, channel_id, uploader_id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, channelId, uploaderId, name, mime, size, now());
  return fmtFile(getFile(id));
}

export const getFile = (id) => db.prepare('SELECT * FROM files WHERE id = ?').get(id);

// ---------- mentions ----------

const MENTION_RE = /<@(\d+)>/g;
const BROADCAST_RE = /<!(channel|here)>/;

/** Users a message body notifies: explicit <@id> mentions (members only) or everyone for <!channel>. */
function mentionedUserIds(channelId, body) {
  const members = new Set(channelMemberIds(channelId));
  if (BROADCAST_RE.test(body)) return [...members];
  const ids = new Set();
  for (const [, id] of body.matchAll(MENTION_RE)) if (members.has(Number(id))) ids.add(Number(id));
  return [...ids];
}

function saveMentions(messageId, channelId, body) {
  db.prepare('DELETE FROM mentions WHERE message_id = ?').run(messageId);
  const insert = db.prepare('INSERT OR IGNORE INTO mentions (message_id, user_id) VALUES (?, ?)');
  for (const uid of mentionedUserIds(channelId, body)) insert.run(messageId, uid);
}

// ---------- reactions ----------

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '🎉', '🙏', '👀', '✅', '🔥', '😮', '😢', '👏', '💯'];

export function toggleReaction(messageId, userId, emoji) {
  const exists = db
    .prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
    .get(messageId, userId, emoji);
  if (exists) {
    db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(messageId, userId, emoji);
  } else {
    db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(
      messageId,
      userId,
      emoji,
      now()
    );
  }
  return reactionsFor([messageId]).get(messageId) ?? [];
}

/** messageId -> [{ emoji, userIds }] in the order each emoji was first used. */
function reactionsFor(messageIds) {
  const out = new Map();
  if (!messageIds.length) return out;
  const rows = db
    .prepare(
      `SELECT message_id, emoji, user_id FROM reactions
       WHERE message_id IN (${placeholders(messageIds)}) ORDER BY created_at`
    )
    .all(...messageIds);
  for (const r of rows) {
    if (!out.has(r.message_id)) out.set(r.message_id, []);
    const list = out.get(r.message_id);
    let entry = list.find((e) => e.emoji === r.emoji);
    if (!entry) list.push((entry = { emoji: r.emoji, userIds: [] }));
    entry.userIds.push(r.user_id);
  }
  return out;
}

// ---------- messages ----------

const MSG_SELECT = `
  SELECT m.id, m.channel_id AS channelId, m.user_id AS userId, u.name AS userName,
         m.body, m.created_at AS createdAt, m.edited_at AS editedAt, m.deleted,
         m.parent_id AS parentId, m.reply_count AS replyCount, m.last_reply_at AS lastReplyAt
  FROM messages m JOIN users u ON u.id = m.user_id`;

/** Attach reactions, files and reply participants to raw message rows. */
function hydrate(rows) {
  if (!rows.length) return [];
  const ids = rows.map((m) => m.id);
  const reactions = reactionsFor(ids);
  const files = new Map();
  for (const f of db
    .prepare(`SELECT * FROM files WHERE message_id IN (${placeholders(ids)}) ORDER BY created_at`)
    .all(...ids)) {
    if (!files.has(f.message_id)) files.set(f.message_id, []);
    files.get(f.message_id).push(fmtFile(f));
  }
  const mentions = new Map();
  for (const r of db
    .prepare(`SELECT message_id, user_id FROM mentions WHERE message_id IN (${placeholders(ids)})`)
    .all(...ids)) {
    if (!mentions.has(r.message_id)) mentions.set(r.message_id, []);
    mentions.get(r.message_id).push(r.user_id);
  }
  const parentIds = rows.filter((m) => m.replyCount > 0).map((m) => m.id);
  const repliers = new Map();
  if (parentIds.length) {
    for (const r of db
      .prepare(
        `SELECT parent_id, user_id, MAX(id) AS last FROM messages
         WHERE parent_id IN (${placeholders(parentIds)}) AND deleted = 0
         GROUP BY parent_id, user_id ORDER BY last DESC`
      )
      .all(...parentIds)) {
      if (!repliers.has(r.parent_id)) repliers.set(r.parent_id, []);
      repliers.get(r.parent_id).push(r.user_id);
    }
  }
  return rows.map((m) => ({
    ...m,
    deleted: !!m.deleted,
    body: m.deleted ? '' : m.body,
    reactions: m.deleted ? [] : reactions.get(m.id) ?? [],
    files: m.deleted ? [] : files.get(m.id) ?? [],
    mentionIds: mentions.get(m.id) ?? [],
    replyUserIds: (repliers.get(m.id) ?? []).slice(0, 5),
  }));
}

export const getMessage = (id) => hydrate(db.prepare(`${MSG_SELECT} WHERE m.id = ?`).all(id))[0];

// Top-level messages; a deleted parent stays (as a placeholder) while it still has replies.
const TOP_LEVEL = 'm.channel_id = ? AND m.parent_id IS NULL AND (m.deleted = 0 OR m.reply_count > 0)';

export function listMessages(channelId, { before, after, around, limit }) {
  const page = (where, order, ...args) =>
    db.prepare(`${MSG_SELECT} WHERE ${TOP_LEVEL} AND ${where} ORDER BY m.id ${order} LIMIT ?`).all(channelId, ...args, limit);

  if (around) {
    const older = page('m.id <= ?', 'DESC', around).reverse();
    const newer = page('m.id > ?', 'ASC', around);
    return { messages: hydrate([...older, ...newer]), hasMore: older.length === limit, hasNewer: newer.length === limit };
  }
  if (after) {
    const newer = page('m.id > ?', 'ASC', after);
    return { messages: hydrate(newer), hasMore: undefined, hasNewer: newer.length === limit };
  }
  const older = page('m.id < ?', 'DESC', before ?? Number.MAX_SAFE_INTEGER).reverse();
  return { messages: hydrate(older), hasMore: older.length === limit, hasNewer: false };
}

export function listReplies(parentId) {
  return hydrate(
    db.prepare(`${MSG_SELECT} WHERE m.parent_id = ? AND m.deleted = 0 ORDER BY m.id LIMIT 1000`).all(parentId)
  );
}

/** Users following a thread: the parent's author and everyone who replied. */
export function threadUserIds(parentId) {
  return db
    .prepare('SELECT user_id FROM messages WHERE id = ? UNION SELECT user_id FROM messages WHERE parent_id = ? AND deleted = 0')
    .all(parentId, parentId)
    .map((r) => r.user_id);
}

export function createMessage(channelId, userId, body, { parentId = null, fileIds = [] } = {}) {
  return tx(() => {
    const ts = now();
    const { lastInsertRowid } = db
      .prepare('INSERT INTO messages (channel_id, user_id, body, created_at, parent_id) VALUES (?, ?, ?, ?, ?)')
      .run(channelId, userId, body, ts, parentId);
    const id = Number(lastInsertRowid);

    if (parentId) {
      db.prepare('UPDATE messages SET reply_count = reply_count + 1, last_reply_at = ? WHERE id = ?').run(ts, parentId);
    }
    if (fileIds.length) {
      const { changes } = db
        .prepare(
          `UPDATE files SET message_id = ?
           WHERE id IN (${placeholders(fileIds)}) AND uploader_id = ? AND channel_id = ? AND message_id IS NULL`
        )
        .run(id, ...fileIds, userId, channelId);
      if (Number(changes) !== fileIds.length) throw new HttpError(400, 'One or more attachments are no longer available');
    }
    saveMentions(id, channelId, body);
    db.prepare('UPDATE channel_members SET last_read_id = max(last_read_id, ?) WHERE channel_id = ? AND user_id = ?').run(
      id,
      channelId,
      userId
    );
    return getMessage(id);
  });
}

export function editMessage(id, body) {
  return tx(() => {
    db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(body, now(), id);
    const msg = db.prepare('SELECT channel_id FROM messages WHERE id = ?').get(id);
    saveMentions(id, msg.channel_id, body);
    return getMessage(id);
  });
}

/** Soft-delete. Returns the parent id if this was a thread reply. */
export function deleteMessage(id) {
  return tx(() => {
    const msg = db.prepare('SELECT parent_id FROM messages WHERE id = ?').get(id);
    db.prepare("UPDATE messages SET deleted = 1, body = '' WHERE id = ?").run(id);
    db.prepare('DELETE FROM reactions WHERE message_id = ?').run(id);
    db.prepare('DELETE FROM mentions WHERE message_id = ?').run(id);
    if (msg?.parent_id) {
      db.prepare('UPDATE messages SET reply_count = max(reply_count - 1, 0) WHERE id = ?').run(msg.parent_id);
    }
    return msg?.parent_id ?? null;
  });
}

// ---------- search ----------

const HL_START = '\u0001';
const HL_END = '\u0002';

/** Turn free text into a safe FTS5 query: every word must match, the last one as a prefix. */
function ftsQuery(text) {
  const words = text.split(/\s+/).filter(Boolean).slice(0, 12);
  return words.map((w, i) => `"${w.replace(/"/g, '""')}"${i === words.length - 1 ? '*' : ''}`).join(' ');
}

export function searchMessages(userId, { text, channelName, fromUserId, limit = 50 }) {
  const where = ['cm.user_id = ?', 'm.deleted = 0'];
  const args = [userId];
  if (channelName) {
    where.push('c.name = ?');
    args.push(channelName);
  }
  if (fromUserId) {
    where.push('m.user_id = ?');
    args.push(fromUserId);
  }
  const base = `
    FROM messages m
    JOIN users u ON u.id = m.user_id
    JOIN channels c ON c.id = m.channel_id
    JOIN channel_members cm ON cm.channel_id = m.channel_id`;
  const cols = `m.id, m.channel_id AS channelId, m.user_id AS userId, u.name AS userName,
    m.created_at AS createdAt, m.parent_id AS parentId, c.name AS channelName, c.is_dm AS isDm`;

  let rows;
  if (text) {
    rows = db
      .prepare(
        `SELECT ${cols}, snippet(messages_fts, 0, '${HL_START}', '${HL_END}', '…', 24) AS snippet
         FROM messages_fts ${base.replace('FROM messages m', 'JOIN messages m ON m.id = messages_fts.rowid')}
         WHERE messages_fts MATCH ? AND ${where.join(' AND ')}
         ORDER BY m.id DESC LIMIT ?`
      )
      .all(ftsQuery(text), ...args, limit);
  } else {
    rows = db
      .prepare(`SELECT ${cols}, m.body AS snippet ${base} WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ?`)
      .all(...args, limit);
  }
  return rows.map((r) => ({ ...r, isDm: !!r.isDm }));
}
