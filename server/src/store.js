import { db, now, tx } from './db.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- users ----------

export const publicUser = (u) => u && { id: u.id, email: u.email, name: u.name, title: u.title };

export const getUser = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
export const getUserByEmail = (email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
export const listUsers = () =>
  db.prepare('SELECT * FROM users ORDER BY name COLLATE NOCASE').all().map(publicUser);

export function createUser({ email, name, passwordHash }) {
  return tx(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(email, name, passwordHash, now());
    const id = Number(lastInsertRowid);
    const general = db.prepare("SELECT id FROM channels WHERE name = 'general'").get();
    if (general) addMember(general.id, id);
    return getUser(id);
  });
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
       WHERE m.channel_id = c.id AND m.id > cm.last_read_id AND m.user_id <> ? AND m.deleted = 0) AS unread
  FROM channels c
  JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?`;

const fmtChannel = (c) => c && { ...c, isPrivate: !!c.isPrivate, isDm: !!c.isDm };

export const listChannelsFor = (userId) =>
  db
    .prepare(`${CHANNEL_FOR_USER} ORDER BY c.is_dm, c.name`)
    .all(userId, userId, userId, userId)
    .map(fmtChannel);

export const getChannelFor = (channelId, userId) =>
  fmtChannel(db.prepare(`${CHANNEL_FOR_USER} WHERE c.id = ?`).get(userId, userId, userId, userId, channelId));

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

// ---------- messages ----------

const MSG_SELECT = `
  SELECT m.id, m.channel_id AS channelId, m.user_id AS userId, u.name AS userName,
         m.body, m.created_at AS createdAt, m.edited_at AS editedAt, m.deleted
  FROM messages m JOIN users u ON u.id = m.user_id`;

const fmtMessage = (m) => m && { ...m, deleted: !!m.deleted, body: m.deleted ? '' : m.body };

export const getMessage = (id) => fmtMessage(db.prepare(`${MSG_SELECT} WHERE m.id = ?`).get(id));

export function listMessages(channelId, { before, limit }) {
  const rows = db
    .prepare(`${MSG_SELECT} WHERE m.channel_id = ? AND m.deleted = 0 AND m.id < ? ORDER BY m.id DESC LIMIT ?`)
    .all(channelId, before ?? Number.MAX_SAFE_INTEGER, limit);
  return rows.reverse().map(fmtMessage);
}

export function createMessage(channelId, userId, body) {
  return tx(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO messages (channel_id, user_id, body, created_at) VALUES (?, ?, ?, ?)')
      .run(channelId, userId, body, now());
    const id = Number(lastInsertRowid);
    db.prepare('UPDATE channel_members SET last_read_id = ? WHERE channel_id = ? AND user_id = ?').run(
      id,
      channelId,
      userId
    );
    return getMessage(id);
  });
}

export function editMessage(id, body) {
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(body, now(), id);
  return getMessage(id);
}

export function deleteMessage(id) {
  db.prepare("UPDATE messages SET deleted = 1, body = '' WHERE id = ?").run(id);
}
