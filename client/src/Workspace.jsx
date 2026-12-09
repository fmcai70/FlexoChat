import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getToken } from './api.js';
import { APP_NAME, channelLabel } from './util.js';
import { mentionsMe, plainText } from './format.jsx';
import Sidebar from './Sidebar.jsx';
import { ChangePasswordDialog, ManagePeopleDialog } from './Admin.jsx';
import ChannelView from './ChannelView.jsx';
import ThreadPanel from './ThreadPanel.jsx';
import SearchPanel from './SearchPanel.jsx';
import { AddPeopleDialog, BrowseDialog, NewChannelDialog, NewDmDialog } from './Dialogs.jsx';

const TYPING_TTL = 4000;
const DEFAULT_CONFIG = { maxUploadMb: 25, reactions: ['👍', '❤️', '😂', '🎉', '🙏', '👀', '✅', '🔥', '😮', '😢', '👏', '💯'] };

/** Merge message lists, de-duplicated by id, oldest first. */
function merge(a, b) {
  const map = new Map();
  for (const m of a) map.set(m.id, m);
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => x.id - y.id);
}

const patchItems = (items, id, fn) => items.map((m) => (m.id === id ? fn(m) : m));

export default function Workspace({ me, onMeChange, onLogout }) {
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [users, setUsers] = useState({});
  const [channels, setChannels] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState({}); // channelId -> { items, hasMore, hasNewer, loading }
  const [online, setOnline] = useState(() => new Set());
  const [typing, setTyping] = useState({}); // channelId -> { userId: lastSeen }
  const [drafts, setDrafts] = useState({}); // channelId -> text
  const [thread, setThread] = useState(null); // { parentId, channelId, highlightId, parent, replies, loading }
  const [search, setSearch] = useState(null); // { query, results, loading, error }
  const [highlight, setHighlight] = useState(null); // { channelId, messageId }
  const [lightbox, setLightbox] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [connected, setConnected] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [accountsVersion, setAccountsVersion] = useState(0);
  const isAdmin = me.role === 'admin';

  const socketRef = useRef(null);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const threadRef = useRef(thread);
  threadRef.current = thread;
  const usersRef = useRef(users);
  usersRef.current = users;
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

  /** Load a page of channel history: initial (latest), older (`before`), newer (`after`) or `around` a message. */
  const loadMessages = useCallback(async (channelId, { before, after, around } = {}) => {
    setMessages((p) => ({
      ...p,
      [channelId]: around
        ? { items: [], hasMore: true, hasNewer: false, loading: true }
        : { items: [], hasMore: true, hasNewer: false, ...p[channelId], loading: true },
    }));
    const q = before ? `?before=${before}` : after ? `?after=${after}` : around ? `?around=${around}` : '';
    try {
      const r = await api(`/channels/${channelId}/messages${q}`);
      setMessages((p) => {
        const cur = p[channelId] ?? { items: [], hasMore: true, hasNewer: false };
        return {
          ...p,
          [channelId]: {
            items: around ? r.messages : merge(cur.items, r.messages),
            hasMore: after ? cur.hasMore : r.hasMore,
            hasNewer: before ? cur.hasNewer : r.hasNewer,
            loading: false,
          },
        };
      });
    } catch {
      setMessages((p) => ({ ...p, [channelId]: { ...p[channelId], loading: false } }));
    }
  }, []);

  const loadThread = useCallback(async (parentId) => {
    try {
      const { parent, replies } = await api(`/messages/${parentId}/thread`);
      setThread((t) => (t?.parentId === parentId ? { ...t, parent, replies, loading: false } : t));
    } catch (err) {
      setThread((t) => (t?.parentId === parentId ? { ...t, loading: false, error: err.message } : t));
    }
  }, []);

  const openThread = useCallback(
    (parentId, channelId, highlightId = null) => {
      setThread({ parentId, channelId, highlightId, parent: null, replies: [], loading: true });
      loadThread(parentId);
    },
    [loadThread]
  );

  const markRead = useCallback((channelId) => {
    setChannels((cs) => cs.map((c) => (c.id === channelId && (c.unread || c.mentions) ? { ...c, unread: 0, mentions: 0 } : c)));
    api(`/channels/${channelId}/read`, { method: 'POST' }).catch(() => {});
  }, []);

  // ---------- socket ----------
  useEffect(() => {
    api('/config')
      .then((c) => setConfig((d) => ({ ...d, ...c })))
      .catch(() => {});
    loadUsers().catch(() => {});
    loadChannels()
      .then((chs) => setActiveId((id) => id ?? (chs.find((c) => c.name === 'general') ?? chs[0])?.id ?? null))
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
      if (threadRef.current) loadThread(threadRef.current.parentId);
    });
    s.on('disconnect', (reason) => {
      setConnected(false);
      // The server dropped us (account disabled or role changed): reconnect to re-check the account.
      if (reason === 'io server disconnect') setTimeout(() => s.connect(), 500);
    });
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
    s.on('users:changed', () => {
      loadUsers().catch(() => {});
      api('/me')
        .then((r) => onMeChange?.(r.user))
        .catch(() => {});
    });
    s.on('accounts:changed', () => setAccountsVersion((v) => v + 1));
    s.on('channels:changed', () => loadChannels().catch(() => {}));

    s.on('message:new', (msg) => {
      const viewingChannel = msg.channelId === activeRef.current && document.visibilityState === 'visible';
      const mine = msg.userId === me.id;
      const mentioned = !mine && mentionsMe(msg, me.id);

      if (msg.parentId) {
        setThread((t) => (t?.parentId === msg.parentId ? { ...t, replies: merge(t.replies, [msg]) } : t));
        if (mine) return;
        const viewingThread = threadRef.current?.parentId === msg.parentId && document.visibilityState === 'visible';
        if (mentioned && !viewingChannel) {
          setChannels((cs) => cs.map((c) => (c.id === msg.channelId ? { ...c, mentions: c.mentions + 1 } : c)));
        }
        if (!viewingThread && (mentioned || (msg.threadUserIds ?? []).includes(me.id))) notify(msg, 'thread');
        return;
      }

      setMessages((p) => {
        const cur = p[msg.channelId];
        // While viewing older history (hasNewer), skip it to avoid a gap; "Jump to latest" reloads.
        return cur && !cur.hasNewer ? { ...p, [msg.channelId]: { ...cur, items: merge(cur.items, [msg]) } } : p;
      });
      setTyping((p) => {
        if (!p[msg.channelId]?.[msg.userId]) return p;
        const { [msg.userId]: _gone, ...rest } = p[msg.channelId];
        return { ...p, [msg.channelId]: rest };
      });
      if (mine) return;

      if (viewingChannel) {
        api(`/channels/${msg.channelId}/read`, { method: 'POST' }).catch(() => {});
        return;
      }
      const ch = channelsRef.current.find((c) => c.id === msg.channelId);
      if (!ch) loadChannels().catch(() => {});
      setChannels((cs) =>
        cs.map((c) => (c.id === msg.channelId ? { ...c, unread: c.unread + 1, mentions: c.mentions + (mentioned ? 1 : 0) } : c))
      );
      if (mentioned || !ch || ch.isDm) notify(msg);
    });

    s.on('message:updated', (msg) => {
      if (msg.parentId) {
        setThread((t) => (t?.parentId === msg.parentId ? { ...t, replies: patchItems(t.replies, msg.id, () => msg) } : t));
        return;
      }
      setThread((t) => (t?.parentId === msg.id ? { ...t, parent: msg } : t));
      setMessages((p) => {
        const cur = p[msg.channelId];
        if (!cur) return p;
        return { ...p, [msg.channelId]: { ...cur, items: patchItems(cur.items, msg.id, () => msg) } };
      });
    });

    s.on('message:deleted', ({ id, channelId, parentId }) => {
      if (parentId) {
        setThread((t) => (t?.parentId === parentId ? { ...t, replies: t.replies.filter((m) => m.id !== id) } : t));
        return;
      }
      setThread((t) => (t?.parentId === id ? null : t));
      setMessages((p) => {
        const cur = p[channelId];
        if (!cur) return p;
        return { ...p, [channelId]: { ...cur, items: cur.items.filter((m) => m.id !== id) } };
      });
    });

    s.on('message:reactions', ({ id, channelId, parentId, reactions }) => {
      const set = (m) => ({ ...m, reactions });
      setThread((t) => {
        if (!t) return t;
        if (t.parentId === id && t.parent) return { ...t, parent: set(t.parent) };
        if (t.parentId === parentId) return { ...t, replies: patchItems(t.replies, id, set) };
        return t;
      });
      if (parentId) return;
      setMessages((p) => {
        const cur = p[channelId];
        if (!cur) return p;
        return { ...p, [channelId]: { ...cur, items: patchItems(cur.items, id, set) } };
      });
    });

    s.on('typing', ({ channelId, userId }) =>
      setTyping((p) => ({ ...p, [channelId]: { ...p[channelId], [userId]: Date.now() } }))
    );

    function notify(msg, kind) {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const ch = channelsRef.current.find((c) => c.id === msg.channelId);
      const where = !ch || ch.isDm ? '' : ` in #${ch.name}`;
      const title = kind === 'thread' ? `${msg.userName} replied in a thread${where}` : `${msg.userName}${where}`;
      const body = plainText(msg.body, usersRef.current) || (msg.files?.length ? `📎 ${msg.files[0].name}` : '');
      const n = new Notification(title, { body: body.slice(0, 140), tag: `ch-${msg.channelId}` });
      n.onclick = () => {
        window.focus();
        setActiveId(msg.channelId);
        if (msg.parentId) openThread(msg.parentId, msg.channelId, msg.id);
        n.close();
      };
    }

    return () => {
      s.disconnect();
    };
  }, [me.id, loadChannels, loadUsers, loadMessages, loadThread, openThread]);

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
        if (ch?.unread || ch?.mentions) markRead(ch.id);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [markRead]);

  // Clear a search highlight a few seconds after jumping.
  useEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(null), 4000);
    return () => clearTimeout(t);
  }, [highlight]);

  const badgeCount = channels.reduce((n, c) => n + (c.isDm ? c.unread : c.mentions), 0);
  useEffect(() => {
    document.title = badgeCount ? `(${badgeCount}) ${APP_NAME}` : APP_NAME;
  }, [badgeCount]);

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

  const selectChannel = useCallback((id) => {
    setActiveId(id);
    setThread((t) => (t && t.channelId !== id ? null : t));
  }, []);

  const openDm = useCallback(
    async (userId) => {
      const { channel } = await api('/dms', { method: 'POST', body: { userId } });
      await loadChannels();
      selectChannel(channel.id);
    },
    [loadChannels, selectChannel]
  );

  const runSearch = useCallback(async (query) => {
    const q = query.trim();
    if (!q) return setSearch(null);
    setThread(null);
    setSearch({ query: q, results: [], loading: true });
    try {
      const { results } = await api(`/search?q=${encodeURIComponent(q)}`);
      setSearch((s) => (s?.query === q ? { ...s, results, loading: false } : s));
    } catch (err) {
      setSearch((s) => (s?.query === q ? { ...s, loading: false, error: err.message } : s));
    }
  }, []);

  const openResult = useCallback(
    (r) => {
      setActiveId(r.channelId);
      if (r.parentId) {
        openThread(r.parentId, r.channelId, r.id);
        loadMessages(r.channelId, { around: r.parentId });
        setHighlight({ channelId: r.channelId, messageId: r.parentId });
      } else {
        loadMessages(r.channelId, { around: r.id });
        setHighlight({ channelId: r.channelId, messageId: r.id });
      }
    },
    [openThread, loadMessages]
  );

  const messageActions = {
    onEdit: (id, body) => emit('message:edit', { id, body }),
    onDelete: (id) => emit('message:delete', { id }),
    onToggleReaction: (messageId, emoji) => emit('reaction:toggle', { messageId, emoji }),
    onOpenDm: openDm,
    onOpenImage: setLightbox,
  };

  const active = channels.find((c) => c.id === activeId) ?? null;
  const threadChannel = thread ? channels.find((c) => c.id === thread.channelId) : null;

  const typingIds = useMemo(
    () =>
      Object.keys(typing[activeId] ?? {})
        .map(Number)
        .filter((id) => id !== me.id),
    [typing, activeId, me.id]
  );

  // Admins see how many sign-ups are waiting.
  useEffect(() => {
    if (!isAdmin) return setPendingCount(0);
    api('/admin/pending-count')
      .then((r) => setPendingCount(r.count))
      .catch(() => {});
  }, [isAdmin, accountsVersion]);

  return (
    <div className="workspace">
      <Sidebar
        me={me}
        channels={channels}
        users={users}
        online={online}
        activeId={activeId}
        onSelect={selectChannel}
        onSearch={runSearch}
        onNewChannel={() => setDialog('newChannel')}
        onBrowse={() => setDialog('browse')}
        onNewDm={() => setDialog('newDm')}
        onLogout={onLogout}
        isAdmin={isAdmin}
        pendingCount={pendingCount}
        onManagePeople={() => setDialog('people')}
        onChangePassword={() => setDialog('password')}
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
            highlightId={highlight?.channelId === active.id ? highlight.messageId : null}
            reactionEmojis={config.reactions}
            maxUploadMb={config.maxUploadMb}
            draft={drafts[active.id] ?? ''}
            onDraftChange={(text) => setDrafts((d) => ({ ...d, [active.id]: text }))}
            onLoadOlder={(before) => loadMessages(active.id, { before })}
            onLoadNewer={(after) => loadMessages(active.id, { after })}
            onJumpToLatest={() => {
              setMessages((p) => ({ ...p, [active.id]: undefined }));
              setHighlight(null);
              loadMessages(active.id);
            }}
            onSend={(body, fileIds) => emit('message:send', { channelId: active.id, body, fileIds })}
            onReply={(m) => openThread(m.id, active.id)}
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
              selectChannel((chs.find((c) => c.name === 'general') ?? chs[0])?.id ?? null);
            }}
            {...messageActions}
          />
        ) : (
          <div className="empty-main">Pick a channel or start a conversation.</div>
        )}
      </main>

      {thread ? (
        <ThreadPanel
          key={thread.parentId}
          me={me}
          channel={threadChannel}
          channelTitle={threadChannel ? (threadChannel.isDm ? channelLabel(threadChannel, users) : `#${threadChannel.name}`) : ''}
          users={users}
          data={thread}
          highlightId={thread.highlightId}
          reactionEmojis={config.reactions}
          maxUploadMb={config.maxUploadMb}
          onClose={() => setThread(null)}
          onSend={(body, fileIds) =>
            emit('message:send', { channelId: thread.channelId, parentId: thread.parentId, body, fileIds })
          }
          {...messageActions}
        />
      ) : (
        search && (
          <SearchPanel search={search} channels={channels} users={users} onClose={() => setSearch(null)} onOpen={openResult} />
        )
      )}

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox.url} alt={lightbox.name} />
          <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <span>{lightbox.name}</span>
            <a className="btn small" href={lightbox.url} download={lightbox.name}>
              Download
            </a>
            <button className="btn small" onClick={() => setLightbox(null)}>
              Close
            </button>
          </div>
        </div>
      )}

      {dialog === 'people' && isAdmin && (
        <ManagePeopleDialog me={me} refreshKey={accountsVersion} onClose={() => setDialog(null)} />
      )}
      {dialog === 'password' && <ChangePasswordDialog onClose={() => setDialog(null)} />}
      {dialog === 'newChannel' && (
        <NewChannelDialog
          onClose={() => setDialog(null)}
          onCreated={async (channel) => {
            setDialog(null);
            await loadChannels();
            selectChannel(channel.id);
          }}
        />
      )}
      {dialog === 'browse' && (
        <BrowseDialog
          onClose={() => setDialog(null)}
          onOpen={async (id) => {
            setDialog(null);
            await loadChannels();
            selectChannel(id);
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
