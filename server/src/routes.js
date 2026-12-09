import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import { rateLimit, requireAdmin, requireAuth, signToken } from './auth.js';
import { UPLOAD_DIR } from './db.js';
import * as store from './store.js';

const { HttpError } = store;

export const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 25;
const BLOCKED_EXTENSIONS = new Set(
  'exe bat cmd com msi msp ps1 psm1 vbs vbe js jse wsf wsh scr pif cpl dll jar hta lnk reg'.split(' ')
);

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, _file, cb) => cb(null, crypto.randomUUID()),
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    // Browsers send UTF-8 names; busboy decodes them as latin1.
    file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(file.originalname).slice(1).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext)) return cb(new HttpError(400, `.${ext} files can't be shared for security reasons`));
    cb(null, true);
  },
});

const ALLOWED_DOMAIN = (process.env.ALLOWED_EMAIL_DOMAIN || '').trim().toLowerCase().replace(/^@/, '');
const CHANNEL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;

const str = (v) => (typeof v === 'string' ? v : '');
const room = (channelId) => `ch:${channelId}`;
const userRoom = (userId) => `user:${userId}`;

const MINUTE = 60 * 1000;
// Per IP: 20 sign-in attempts / 15 min; per email: 10 / 15 min; sign-ups: 10 / hour.
const loginByIp = rateLimit({ windowMs: 15 * MINUTE, max: 20, key: (req) => req.ip });
const loginByEmail = rateLimit({ windowMs: 15 * MINUTE, max: 10, key: (req) => str(req.body?.email).trim().toLowerCase() });
const signupByIp = rateLimit({ windowMs: 60 * MINUTE, max: 10, key: (req) => req.ip, message: 'Too many sign-ups from this network. Try again later.' });

const PENDING_MESSAGE = 'Your account is waiting for an admin to approve it.';
const DISABLED_MESSAGE = 'This account has been disabled. Contact your admin.';

export function createApiRouter(io) {
  const r = Router();

  /** Put a user's open sockets into a channel room and tell their clients to refresh. */
  const attach = (userId, channelId) => {
    io.in(userRoom(userId)).socketsJoin(room(channelId));
    io.to(userRoom(userId)).emit('channels:changed');
  };
  const detach = (userId, channelId) => {
    io.in(userRoom(userId)).socketsLeave(room(channelId));
    io.to(userRoom(userId)).emit('channels:changed');
  };

  const loadChannel = (req, { requireMembership = true } = {}) => {
    const channel = store.getChannel(Number(req.params.id));
    if (!channel) throw new HttpError(404, 'Channel not found');
    const member = store.isMember(channel.id, req.user.id);
    if (requireMembership && !member) throw new HttpError(403, 'You are not a member of this channel');
    return { channel, member };
  };

  // ---------- auth ----------

  r.get('/config', (_req, res) =>
    res.json({ allowedEmailDomain: ALLOWED_DOMAIN || null, maxUploadMb: MAX_UPLOAD_MB, reactions: store.REACTION_EMOJIS })
  );

  r.post('/auth/register', signupByIp, async (req, res) => {
    const email = str(req.body?.email).trim().toLowerCase();
    const name = str(req.body?.name).trim();
    const password = str(req.body?.password);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address');
    if (ALLOWED_DOMAIN && !email.endsWith(`@${ALLOWED_DOMAIN}`))
      throw new HttpError(403, `Only @${ALLOWED_DOMAIN} email addresses can sign up`);
    if (!name || name.length > 80) throw new HttpError(400, 'Enter your name (max 80 characters)');
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    if (store.getUserByEmail(email)) throw new HttpError(409, 'An account with that email already exists');

    const passwordHash = await bcrypt.hash(password, 10);
    const user = store.createUser({ email, name, passwordHash });
    if (user.status !== 'active') {
      io.to('admins').emit('accounts:changed');
      return res.status(202).json({ pending: true, message: PENDING_MESSAGE });
    }
    io.emit('user:new', store.publicUser(user));
    res.status(201).json({ token: signToken(user.id), user: store.publicUser(user) });
  });

  r.post('/auth/login', loginByIp, loginByEmail, async (req, res) => {
    const email = str(req.body?.email).trim().toLowerCase();
    const password = str(req.body?.password);
    const user = store.getUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.password_hash)))
      throw new HttpError(401, 'Incorrect email or password');
    if (user.status === 'pending') throw new HttpError(403, PENDING_MESSAGE);
    if (user.status !== 'active') throw new HttpError(403, DISABLED_MESSAGE);
    res.json({ token: signToken(user.id), user: store.publicUser(user) });
  });

  // File downloads use signed, expiring links (so <img> tags work without auth headers).
  r.get('/files/:id/:name', (req, res) => {
    const { id } = req.params;
    if (!store.verifyFileLink(id, req.query.exp, req.query.sig)) throw new HttpError(403, 'This link has expired');
    const file = store.getFile(id);
    if (!file || !file.message_id) throw new HttpError(404, 'File not found');
    const inline = store.isInlineType(file.mime);
    const encoded = encodeURIComponent(file.name);
    res.set({
      'Content-Type': inline ? file.mime : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=86400',
      ...(file.mime === 'application/pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox" }),
    });
    res.sendFile(file.id, { root: UPLOAD_DIR });
  });

  // Everything below needs a signed-in user.
  r.use(requireAuth);

  r.get('/me', (req, res) => res.json({ user: store.publicUser(req.user) }));
  r.get('/users', (_req, res) => res.json({ users: store.listUsers() }));

  r.post('/me/password', async (req, res) => {
    const current = str(req.body?.currentPassword);
    const next = str(req.body?.newPassword);
    if (!(await bcrypt.compare(current, req.user.password_hash))) throw new HttpError(400, 'Current password is incorrect');
    if (next.length < 8) throw new HttpError(400, 'New password must be at least 8 characters');
    store.setPassword(req.user.id, await bcrypt.hash(next, 10));
    res.json({ ok: true });
  });

  // ---------- admin: accounts ----------

  const notifyAccounts = () => io.to('admins').emit('accounts:changed');
  const kick = (userId) => io.in(userRoom(userId)).disconnectSockets(true);

  r.get('/admin/accounts', requireAdmin, (_req, res) => res.json({ accounts: store.listAccounts() }));

  r.post('/admin/accounts/:id/approve', requireAdmin, (req, res) => {
    const user = store.setStatus(Number(req.params.id), 'active');
    io.emit('user:new', store.publicUser(user));
    io.emit('channels:changed'); // member counts (#general) changed
    notifyAccounts();
    res.json({ ok: true });
  });

  r.post('/admin/accounts/:id/disable', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (id === req.user.id) throw new HttpError(400, "You can't disable your own account");
    store.setStatus(id, 'disabled');
    kick(id);
    io.emit('users:changed');
    notifyAccounts();
    res.json({ ok: true });
  });

  r.post('/admin/accounts/:id/enable', requireAdmin, (req, res) => {
    const user = store.setStatus(Number(req.params.id), 'active');
    io.emit('user:new', store.publicUser(user));
    io.emit('channels:changed'); // member counts (#general) changed
    notifyAccounts();
    res.json({ ok: true });
  });

  r.post('/admin/accounts/:id/role', requireAdmin, (req, res) => {
    const role = req.body?.role === 'admin' ? 'admin' : 'member';
    const id = Number(req.params.id);
    if (id === req.user.id && role !== 'admin') throw new HttpError(400, "You can't remove your own admin role");
    store.setRole(id, role);
    kick(id); // reconnect so their admin room membership is refreshed
    io.emit('users:changed');
    notifyAccounts();
    res.json({ ok: true });
  });

  r.post('/admin/accounts/:id/reset-password', requireAdmin, async (req, res) => {
    const user = store.getUser(Number(req.params.id));
    if (!user) throw new HttpError(404, 'User not found');
    // Readable temporary password, e.g. "flexo-7k2m-9qpd"; shown once to the admin.
    const part = () => crypto.randomBytes(3).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 4);
    const temp = `flexo-${part()}-${part()}`;
    store.setPassword(user.id, await bcrypt.hash(temp, 10));
    res.json({ temporaryPassword: temp });
  });

  r.delete('/admin/accounts/:id', requireAdmin, (req, res) => {
    store.deletePendingUser(Number(req.params.id));
    notifyAccounts();
    res.json({ ok: true });
  });

  r.get('/admin/pending-count', requireAdmin, (_req, res) => res.json({ count: store.pendingCount() }));

  // ---------- channels ----------

  r.get('/channels', (req, res) => res.json({ channels: store.listChannelsFor(req.user.id) }));
  r.get('/channels/browse', (req, res) => res.json({ channels: store.browseChannels(req.user.id) }));

  r.post('/channels', (req, res) => {
    const name = str(req.body?.name).trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
    const topic = str(req.body?.topic).trim().slice(0, 250);
    const isPrivate = !!req.body?.isPrivate;
    if (!CHANNEL_NAME_RE.test(name))
      throw new HttpError(400, 'Channel names use lowercase letters, numbers, - and _ (max 80)');
    if (store.getChannelByName(name)) throw new HttpError(409, `#${name} already exists`);

    const id = store.createChannel({ name, topic, isPrivate, createdBy: req.user.id });
    attach(req.user.id, id);
    res.status(201).json({ channel: store.getChannelFor(id, req.user.id) });
  });

  r.patch('/channels/:id', (req, res) => {
    const { channel } = loadChannel(req);
    if (channel.is_dm) throw new HttpError(400, 'Direct messages have no topic');
    store.updateTopic(channel.id, str(req.body?.topic).trim().slice(0, 250));
    io.to(room(channel.id)).emit('channels:changed');
    res.json({ channel: store.getChannelFor(channel.id, req.user.id) });
  });

  r.post('/channels/:id/join', (req, res) => {
    const { channel } = loadChannel(req, { requireMembership: false });
    if (channel.is_dm || channel.is_private) throw new HttpError(403, 'This channel is private');
    store.addMember(channel.id, req.user.id);
    attach(req.user.id, channel.id);
    res.json({ channel: store.getChannelFor(channel.id, req.user.id) });
  });

  r.post('/channels/:id/leave', (req, res) => {
    const { channel } = loadChannel(req);
    if (channel.is_dm) throw new HttpError(400, "You can't leave a direct message");
    store.removeMember(channel.id, req.user.id);
    detach(req.user.id, channel.id);
    res.json({ ok: true });
  });

  r.get('/channels/:id/members', (req, res) => {
    const { channel } = loadChannel(req);
    res.json({ userIds: store.channelMemberIds(channel.id) });
  });

  r.post('/channels/:id/members', (req, res) => {
    const { channel } = loadChannel(req);
    if (channel.is_dm) throw new HttpError(400, "You can't add people to a direct message");
    const target = store.getUser(Number(req.body?.userId));
    if (!target || target.status !== 'active') throw new HttpError(404, 'User not found');
    store.addMember(channel.id, target.id);
    attach(target.id, channel.id);
    io.to(room(channel.id)).emit('channels:changed');
    res.json({ ok: true });
  });

  r.get('/channels/:id/messages', (req, res) => {
    const { channel } = loadChannel(req);
    const num = (v) => (v ? Number(v) || undefined : undefined);
    const around = num(req.query.around);
    const limit = Math.min(Math.max(Number(req.query.limit) || (around ? 25 : 50), 1), 100);
    res.json(store.listMessages(channel.id, { before: num(req.query.before), after: num(req.query.after), around, limit }));
  });

  r.post('/channels/:id/files', (req, res, next) => {
    const { channel } = loadChannel(req);
    upload.single('file')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, `Files can be up to ${MAX_UPLOAD_MB} MB`));
        return next(err instanceof HttpError ? err : new HttpError(400, 'Upload failed'));
      }
      if (!req.file) return next(new HttpError(400, 'No file received'));
      const file = store.createFile({
        id: req.file.filename,
        channelId: channel.id,
        uploaderId: req.user.id,
        name: req.file.originalname.slice(0, 200) || 'file',
        mime: req.file.mimetype || 'application/octet-stream',
        size: req.file.size,
      });
      res.status(201).json({ file });
    });
  });

  r.get('/messages/:id/thread', (req, res) => {
    let msg = store.getMessage(Number(req.params.id));
    if (msg?.parentId) msg = store.getMessage(msg.parentId);
    if (!msg || !store.isMember(msg.channelId, req.user.id)) throw new HttpError(404, 'Message not found');
    res.json({ parent: msg, replies: store.listReplies(msg.id) });
  });

  r.get('/search', (req, res) => {
    let text = str(req.query.q).trim().slice(0, 200);
    let channelName = null;
    let fromUserId = null;
    text = text.replace(/(?:^|\s)in:#?([a-z0-9_-]+)/gi, (_, name) => ((channelName = name.toLowerCase()), ' '));
    text = text.replace(/(?:^|\s)from:@?(\S+)/gi, (_, who) => {
      fromUserId = store.findUserLoose(who)?.id ?? -1;
      return ' ';
    });
    text = text.trim();
    if (!text && !channelName && !fromUserId) return res.json({ results: [] });
    res.json({ results: store.searchMessages(req.user.id, { text, channelName, fromUserId }) });
  });

  r.post('/channels/:id/read', (req, res) => {
    const { channel } = loadChannel(req);
    store.markRead(channel.id, req.user.id);
    res.json({ ok: true });
  });

  // ---------- direct messages ----------

  r.post('/dms', (req, res) => {
    const other = store.getUser(Number(req.body?.userId));
    if (!other || other.status !== 'active') throw new HttpError(404, 'User not found');
    const { id, created } = store.findOrCreateDm(req.user.id, other.id);
    if (created) {
      attach(req.user.id, id);
      if (other.id !== req.user.id) attach(other.id, id);
    }
    res.json({ channel: store.getChannelFor(id, req.user.id) });
  });

  // ---------- errors ----------

  r.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  // eslint-disable-next-line no-unused-vars
  r.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  });

  return r;
}
