import { userFromToken } from './auth.js';
import * as store from './store.js';

const MAX_MESSAGE_LENGTH = 4000;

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
          reply({ ok: false, error: err.expose ? err.message : 'Something went wrong' });
          if (!err.expose) console.error(err);
        }
      });
    const fail = (message) => Object.assign(new Error(message), { expose: true });

    const cleanBody = (body) => {
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text) throw fail('Message is empty');
      if (text.length > MAX_MESSAGE_LENGTH) throw fail(`Messages are limited to ${MAX_MESSAGE_LENGTH} characters`);
      return text;
    };

    const ownMessage = (id) => {
      const msg = store.getMessage(Number(id));
      if (!msg || msg.deleted) throw fail('Message not found');
      if (msg.userId !== me.id) throw fail('You can only change your own messages');
      return msg;
    };

    on('message:send', ({ channelId, body }) => {
      const cid = Number(channelId);
      if (!store.isMember(cid, me.id)) throw fail('You are not a member of this channel');
      const message = store.createMessage(cid, me.id, cleanBody(body));
      io.to(`ch:${cid}`).emit('message:new', message);
      return { message };
    });

    on('message:edit', ({ id, body }) => {
      const msg = ownMessage(id);
      const message = store.editMessage(msg.id, cleanBody(body));
      io.to(`ch:${msg.channelId}`).emit('message:updated', message);
      return { message };
    });

    on('message:delete', ({ id }) => {
      const msg = ownMessage(id);
      store.deleteMessage(msg.id);
      io.to(`ch:${msg.channelId}`).emit('message:deleted', { id: msg.id, channelId: msg.channelId });
    });

    socket.on('typing', (payload) => {
      const cid = Number(payload?.channelId);
      if (cid && socket.rooms.has(`ch:${cid}`)) {
        socket.to(`ch:${cid}`).emit('typing', { channelId: cid, userId: me.id });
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
