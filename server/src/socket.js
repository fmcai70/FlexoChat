import { userFromToken } from './auth.js';
import * as store from './store.js';

const MAX_MESSAGE_LENGTH = 4000;
const MAX_FILES_PER_MESSAGE = 10;

export function setupSocket(io) {
  // userId -> number of open connections (a user may have several tabs/devices)
  const online = new Map();

  io.use((socket, next) => {
    const user = userFromToken(socket.handshake.auth?.token);
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = store.publicUser(user);
    next();
  });

  io.on('connection', (socket) => {
    const me = socket.data.user;
    socket.join(`user:${me.id}`);
    if (me.role === 'admin') socket.join('admins');
    for (const channelId of store.userChannelIds(me.id)) socket.join(`ch:${channelId}`);

    const count = (online.get(me.id) || 0) + 1;
    online.set(me.id, count);
    if (count === 1) socket.broadcast.emit('presence', { userId: me.id, online: true });
    socket.emit('presence:list', [...online.keys()]);

    // Wrap handlers so bad input never crashes the server and the client always gets an answer.
    const on = (event, handler) =>
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          reply({ ok: true, ...(handler(payload ?? {}) || {}) });
        } catch (err) {
          const expose = err.expose || err instanceof store.HttpError;
          reply({ ok: false, error: expose ? err.message : 'Something went wrong' });
          if (!expose) console.error(err);
        }
      });
    const fail = (message) => Object.assign(new Error(message), { expose: true });
    const room = (channelId) => `ch:${channelId}`;

    const cleanBody = (body, { allowEmpty = false } = {}) => {
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text && !allowEmpty) throw fail('Message is empty');
      if (text.length > MAX_MESSAGE_LENGTH) throw fail(`Messages are limited to ${MAX_MESSAGE_LENGTH} characters`);
      return text;
    };

    const visibleMessage = (id) => {
      const msg = store.getMessage(Number(id));
      if (!msg || msg.deleted || !store.isMember(msg.channelId, me.id)) throw fail('Message not found');
      return msg;
    };

    const ownMessage = (id) => {
      const msg = visibleMessage(id);
      if (msg.userId !== me.id) throw fail('You can only change your own messages');
      return msg;
    };

    const emitParentUpdate = (parentId) => {
      const parent = store.getMessage(parentId);
      if (parent) io.to(room(parent.channelId)).emit('message:updated', parent);
    };

    on('message:send', ({ channelId, body, parentId, fileIds }) => {
      const cid = Number(channelId);
      if (!store.isMember(cid, me.id)) throw fail('You are not a member of this channel');

      const files = Array.isArray(fileIds) ? [...new Set(fileIds.map(String))] : [];
      if (files.length > MAX_FILES_PER_MESSAGE) throw fail(`Up to ${MAX_FILES_PER_MESSAGE} files per message`);

      let pid = null;
      if (parentId) {
        const parent = visibleMessage(parentId);
        if (parent.channelId !== cid || parent.parentId) throw fail("Can't reply to that message");
        pid = parent.id;
      }

      const text = cleanBody(body, { allowEmpty: files.length > 0 });
      const message = store.createMessage(cid, me.id, text, { parentId: pid, fileIds: files });
      if (pid) {
        message.threadUserIds = store.threadUserIds(pid);
        emitParentUpdate(pid);
      }
      io.to(room(cid)).emit('message:new', message);
      return { message };
    });

    on('message:edit', ({ id, body }) => {
      const msg = ownMessage(id);
      const message = store.editMessage(msg.id, cleanBody(body, { allowEmpty: msg.files.length > 0 }));
      io.to(room(msg.channelId)).emit('message:updated', message);
      return { message };
    });

    on('message:delete', ({ id }) => {
      const msg = ownMessage(id);
      const parentId = store.deleteMessage(msg.id);
      if (msg.replyCount > 0) {
        // Keep a "message deleted" placeholder so the thread stays reachable.
        io.to(room(msg.channelId)).emit('message:updated', store.getMessage(msg.id));
      } else {
        io.to(room(msg.channelId)).emit('message:deleted', { id: msg.id, channelId: msg.channelId, parentId });
      }
      if (parentId) emitParentUpdate(parentId);
    });

    on('reaction:toggle', ({ messageId, emoji }) => {
      if (!store.REACTION_EMOJIS.includes(emoji)) throw fail('Unsupported reaction');
      const msg = visibleMessage(messageId);
      const reactions = store.toggleReaction(msg.id, me.id, emoji);
      io.to(room(msg.channelId)).emit('message:reactions', {
        id: msg.id,
        channelId: msg.channelId,
        parentId: msg.parentId,
        reactions,
      });
    });

    socket.on('typing', (payload) => {
      const cid = Number(payload?.channelId);
      if (cid && socket.rooms.has(room(cid))) {
        socket.to(room(cid)).emit('typing', { channelId: cid, userId: me.id });
      }
    });

    socket.on('disconnect', () => {
      const left = (online.get(me.id) || 1) - 1;
      if (left > 0) return online.set(me.id, left);
      online.delete(me.id);
      io.emit('presence', { userId: me.id, online: false });
    });
  });
}
