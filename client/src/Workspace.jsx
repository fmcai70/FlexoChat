import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getToken } from './api.js';
import { APP_NAME, channelLabel } from './util.js';
import Sidebar from './Sidebar.jsx';
import ChannelView from './ChannelView.jsx';
import { AddPeopleDialog, BrowseDialog, NewChannelDialog, NewDmDialog } from './Dialogs.jsx';

const TYPING_TTL = 4000;

/** Merge message lists, de-duplicated by id, oldest first. */
function merge(a, b) {
  const map = new Map();
  for (const m of a) map.set(m.id, m);
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => x.id - y.id);
}

export default function Workspace({ me, onLogout }) {
  const [users, setUsers] = useState({});
  const [channels, setChannels] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState({}); // channelId -> { items, hasMore, loading }
  const [online, setOnline] = useState(() => new Set());
  const [typing, setTyping] = useState({}); // channelId -> { userId: lastSeen }
  const [drafts, setDrafts] = useState({}); // channelId -> text
  const [dialog, setDialog] = useState(null);
  const [connected, setConnected] = useState(true);

  const socketRef = useRef(null);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const lastTypingSent = useRef(0);
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  const loadChannels = useCallback(async () => {
    const { channels } = await api('/channels');
    setChannels(channels);
    return channels;
  }, []);

  const loadUsers = useCallback(async () => {
    const { users } = await api('/users');
    setUsers(Object.fromEntries(users.map((u) => [u.id, u])));
  }, []);

  const loadMessages = useCallback(async (channelId, before) => {
    setMessages((p) => ({
      ...p,
      [channelId]: { items: [], hasMore: true, ...p[channelId], loading: true },
    }));
    try {
      const r = await api(`/channels/${channelId}/messages${before ? `?before=${before}` : ''}`);
      setMessages((p) => ({
        ...p,
        [channelId]: { items: merge(p[channelId]?.items ?? [], r.messages), hasMore: r.hasMore, loading: false },
      }));
    } catch {
      setMessages((p) => ({ ...p, [channelId]: { ...p[channelId], loading: false } }));
    }
  }, []);

  const markRead = useCallback((channelId) => {
    setChannels((cs) => cs.map((c) => (c.id === channelId && c.unread ? { ...c, unread: 0 } : c)));
    api(`/channels/${channelId}/read`, { method: 'POST' }).catch(() => {});
  }, []);

  // ---------- socket ----------
  useEffect(() => {
    loadUsers().catch(() => {});
    loadChannels()
      .then((chs) =>
        setActiveId((id) => id ?? (chs.find((c) => c.name === 'general') ?? chs[0])?.id ?? null)
      )
      .catch(() => {});

    const s = io({ auth: { token: getToken() } });
    socketRef.current = s;
    let firstConnect = true;

    s.on('connect', () => {
      setConnected(true);
      if (firstConnect) return void (firstConnect = false);
      // Reconnected: we may have missed events, so refresh everything.
      setMessages({});
      loadUsers().catch(() => {});
      loadChannels().catch(() => {});
      if (activeRef.current) loadMessages(activeRef.current);
    });
    s.on('disconnect', () => setConnected(false));
    s.on('connect_error', (err) => {
      setConnected(false);
      if (err.message === 'unauthorized') onLogoutRef.current();
    });

    s.on('presence:list', (ids) => setOnline(new Set(ids)));
    s.on('presence', ({ userId, online }) =>
      setOnline((prev) => {
        const next = new Set(prev);
        if (online) next.add(userId);
        else next.delete(userId);
        return next;
      })
    );
    s.on('user:new', (u) => setUsers((p) => ({ ...p, [u.id]: u })));
    s.on('channels:changed', () => loadChannels().catch(() => {}));

    s.on('message:new', (msg) => {
      setMessages((p) => {
        const cur = p[msg.channelId];
        return cur ? { ...p, [msg.channelId]: { ...cur, items: merge(cur.items, [msg]) } } : p;
      });
      setTyping((p) => {
        if (!p[msg.channelId]?.[msg.userId]) return p;
        const { [msg.userId]: _gone, ...rest } = p[msg.channelId];
        return { ...p, [msg.channelId]: rest };
      });
      if (msg.userId === me.id) return;

      const viewing = msg.channelId === activeRef.current && document.visibilityState === 'visible';
      if (viewing) {
        api(`/channels/${msg.channelId}/read`, { method: 'POST' }).catch(() => {});
        return;
      }
      if (!channelsRef.current.some((c) => c.id === msg.channelId)) loadChannels().catch(() => {});
      setChannels((cs) => cs.map((c) => (c.id === msg.channelId ? { ...c, unread: c.unread + 1 } : c)));
      notify(msg);
    });

    s.on('message:updated', (msg) =>
      setMessages((p) => {
        const cur = p[msg.channelId];
        if (!cur) return p;
        return { ...p, [msg.channelId]: { ...cur, items: cur.items.map((m) => (m.id === msg.id ? msg : m)) } };
      })
    );

    s.on('message:deleted', ({ id, channelId }) =>
      setMessages((p) => {
        const cur = p[channelId];
        if (!cur) return p;
        return { ...p, [channelId]: { ...cur, items: cur.items.filter((m) => m.id !== id) } };
      })
    );

    s.on('typing', ({ channelId, userId }) =>
      setTyping((p) => ({ ...p, [channelId]: { ...p[channelId], [userId]: Date.now() } }))
    );

    function notify(msg) {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const ch = channelsRef.current.find((c) => c.id === msg.channelId);
      const title = !ch || ch.isDm ? msg.userName : `${msg.userName} in #${ch.name}`;
      const n = new Notification(title, { body: msg.body.slice(0, 140), tag: `ch-${msg.channelId}` });
      n.onclick = () => {
        window.focus();
        setActiveId(msg.channelId);
        n.close();
      };
    }

    return () => {
      s.disconnect();
    };
  }, [me.id, loadChannels, loadUsers, loadMessages]);

  // Expire stale typing indicators.
  useEffect(() => {
    const t = setInterval(
      () =>
        setTyping((p) => {
          let changed = false;
          const next = {};
          for (const [cid, byUser] of Object.entries(p)) {
            const kept = Object.fromEntries(Object.entries(byUser).filter(([, ts]) => Date.now() - ts < TYPING_TTL));
            if (Object.keys(kept).length !== Object.keys(byUser).length) changed = true;
            next[cid] = kept;
          }
          return changed ? next : p;
        }),
      1000
    );
    return () => clearInterval(t);
  }, []);

  // Opening a channel: load its history and mark it read.
  useEffect(() => {
    if (!activeId) return;
    if (!messagesRef.current[activeId]) loadMessages(activeId);
    markRead(activeId);
  }, [activeId, loadMessages, markRead]);

  // Coming back to the tab marks the open channel read.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && activeRef.current) {
        const ch = channelsRef.current.find((c) => c.id === activeRef.current);
        if (ch?.unread) markRead(ch.id);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [markRead]);

  const totalUnread = channels.reduce((n, c) => n + c.unread, 0);
  useEffect(() => {
    document.title = totalUnread ? `(${totalUnread}) ${APP_NAME}` : APP_NAME;
  }, [totalUnread]);

  // ---------- actions ----------
  const emit = useCallback(
    (event, payload) =>
      new Promise((resolve, reject) => {
        socketRef.current.timeout(10000).emit(event, payload, (err, res) => {
          if (err) reject(new Error('Could not reach the server. Check your connection and try again.'));
          else if (!res?.ok) reject(new Error(res?.error || 'Something went wrong'));
          else resolve(res);
        });
      }),
    []
  );

  const openDm = useCallback(
    async (userId) => {
      const { channel } = await api('/dms', { method: 'POST', body: { userId } });
      await loadChannels();
      setActiveId(channel.id);
    },
    [loadChannels]
  );

  const active = channels.find((c) => c.id === activeId) ?? null;

  const typingIds = useMemo(
    () =>
      Object.keys(typing[activeId] ?? {})
        .map(Number)
        .filter((id) => id !== me.id),
    [typing, activeId, me.id]
  );

  return (
    <div className="workspace">
      <Sidebar
        me={me}
        channels={channels}
        users={users}
        online={online}
        activeId={activeId}
        onSelect={setActiveId}
        onNewChannel={() => setDialog('newChannel')}
        onBrowse={() => setDialog('browse')}
        onNewDm={() => setDialog('newDm')}
        onLogout={onLogout}
      />

      <main className="main">
        {!connected && <div className="banner">Connection lost — reconnecting…</div>}
        {active ? (
          <ChannelView
            key={active.id}
            me={me}
            channel={active}
            title={channelLabel(active, users)}
            users={users}
            online={online}
            state={messages[active.id]}
            typingIds={typingIds}
            draft={drafts[active.id] ?? ''}
            onDraftChange={(text) => setDrafts((d) => ({ ...d, [active.id]: text }))}
            onLoadOlder={(before) => loadMessages(active.id, before)}
            onSend={(body) => emit('message:send', { channelId: active.id, body })}
            onEdit={(id, body) => emit('message:edit', { id, body })}
            onDelete={(id) => emit('message:delete', { id })}
            onTyping={() => {
              if (Date.now() - lastTypingSent.current > 2000) {
                lastTypingSent.current = Date.now();
                socketRef.current?.emit('typing', { channelId: active.id });
              }
            }}
            onSetTopic={async (topic) => {
              await api(`/channels/${active.id}`, { method: 'PATCH', body: { topic } });
              await loadChannels();
            }}
            onAddPeople={() => setDialog('addPeople')}
            onLeave={async () => {
              await api(`/channels/${active.id}/leave`, { method: 'POST' });
              const chs = await loadChannels();
              setActiveId((chs.find((c) => c.name === 'general') ?? chs[0])?.id ?? null);
            }}
            onOpenDm={openDm}
          />
        ) : (
          <div className="empty-main">Pick a channel or start a conversation.</div>
        )}
      </main>

      {dialog === 'newChannel' && (
        <NewChannelDialog
          onClose={() => setDialog(null)}
          onCreated={async (channel) => {
            setDialog(null);
            await loadChannels();
            setActiveId(channel.id);
          }}
        />
      )}
      {dialog === 'browse' && (
        <BrowseDialog
          onClose={() => setDialog(null)}
          onOpen={async (id) => {
            setDialog(null);
            await loadChannels();
            setActiveId(id);
          }}
        />
      )}
      {dialog === 'newDm' && (
        <NewDmDialog
          me={me}
          users={users}
          online={online}
          onClose={() => setDialog(null)}
          onPick={async (userId) => {
            setDialog(null);
            await openDm(userId);
          }}
        />
      )}
      {dialog === 'addPeople' && active && (
        <AddPeopleDialog channel={active} users={users} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
