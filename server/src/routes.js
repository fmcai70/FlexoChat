import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { requireAuth, signToken } from './auth.js';
import * as store from './store.js';

const { HttpError } = store;

const ALLOWED_DOMAIN = (process.env.ALLOWED_EMAIL_DOMAIN || '').trim().toLowerCase().replace(/^@/, '');
const CHANNEL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;

const str = (v) => (typeof v === 'string' ? v : '');
const room = (channelId) => `ch:${channelId}`;
const userRoom = (userId) => `user:${userId}`;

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

  r.get('/config', (_req, res) => res.json({ allowedEmailDomain: ALLOWED_DOMAIN || null }));

  r.post('/auth/register', async (req, res) => {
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
    io.emit('user:new', store.publicUser(user));
    res.status(201).json({ token: signToken(user.id), user: store.publicUser(user) });
  });

  r.post('/auth/login', async (req, res) => {
    const email = str(req.body?.email).trim().toLowerCase();
    const password = str(req.body?.password);
    const user = store.getUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.password_hash)))
      throw new HttpError(401, 'Incorrect email or password');
    res.json({ token: signToken(user.id), user: store.publicUser(user) });
  });

  // Everything below needs a signed-in user.
  r.use(requireAuth);

  r.get('/me', (req, res) => res.json({ user: store.publicUser(req.user) }));
  r.get('/users', (_req, res) => res.json({ users: store.listUsers() }));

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
    if (!target) throw new HttpError(404, 'User not found');
    store.addMember(channel.id, target.id);
    attach(target.id, channel.id);
    io.to(room(channel.id)).emit('channels:changed');
    res.json({ ok: true });
  });

  r.get('/channels/:id/messages', (req, res) => {
    const { channel } = loadChannel(req);
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const before = req.query.before ? Number(req.query.before) : undefined;
    const messages = store.listMessages(channel.id, { before, limit });
    res.json({ messages, hasMore: messages.length === limit });
  });

  r.post('/channels/:id/read', (req, res) => {
    const { channel } = loadChannel(req);
    store.markRead(channel.id, req.user.id);
    res.json({ ok: true });
  });

  // ---------- direct messages ----------

  r.post('/dms', (req, res) => {
    const other = store.getUser(Number(req.body?.userId));
    if (!other) throw new HttpError(404, 'User not found');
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
