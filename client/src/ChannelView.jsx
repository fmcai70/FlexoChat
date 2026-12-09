import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatDay, formatTime } from './util.js';
import { Avatar, PresenceDot } from './ui.jsx';

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]])/g;
const GROUP_WINDOW = 5 * 60 * 1000;

function renderBody(text) {
  // split() with a capture group puts the URLs at odd indexes.
  return text.split(URL_RE).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer">
        {part}
      </a>
    ) : (
      part
    )
  );
}

function sameDay(a, b) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

export default function ChannelView({
  me,
  channel,
  title,
  users,
  online,
  state,
  typingIds,
  draft,
  onDraftChange,
  onLoadOlder,
  onSend,
  onEdit,
  onDelete,
  onTyping,
  onSetTopic,
  onAddPeople,
  onLeave,
  onOpenDm,
}) {
  const items = state?.items ?? [];
  const listRef = useRef(null);
  const nearBottom = useRef(true);
  const prev = useRef({ firstId: null, height: 0 });
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');

  // Keep the view pinned to the bottom for new messages, and keep position when older ones load.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const firstId = items[0]?.id ?? null;
    const p = prev.current;
    if (p.firstId !== null && firstId !== null && firstId < p.firstId) {
      el.scrollTop += el.scrollHeight - p.height;
    } else if (nearBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
    prev.current = { firstId, height: el.scrollHeight };
  }, [items]);

  function onScroll() {
    const el = listRef.current;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    prev.current.height = el.scrollHeight;
    if (el.scrollTop < 80 && state?.hasMore && !state.loading && items.length) onLoadOlder(items[0].id);
  }

  async function run(action) {
    setError('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    }
  }

  const dmUser = channel.isDm ? users[channel.dmUserId] : null;
  const placeholder = channel.isDm ? `Message ${title}` : `Message #${channel.name}`;

  return (
    <section className="channel">
      <header className="channel-header">
        <div className="ch-title">
          {channel.isDm ? (
            <>
              <PresenceDot online={online.has(channel.dmUserId)} />
              {title}
            </>
          ) : (
            <>
              <span className="ch-hash">{channel.isPrivate ? '🔒' : '#'}</span>
              {channel.name}
            </>
          )}
        </div>
        {!channel.isDm && (
          <button
            className="ch-topic"
            title="Edit topic"
            onClick={() => {
              const topic = window.prompt('Channel topic', channel.topic);
              if (topic !== null) run(() => onSetTopic(topic));
            }}
          >
            {channel.topic || 'Add a topic'}
          </button>
        )}
        {dmUser && <span className="ch-topic static">{dmUser.email}</span>}
        <div className="spacer" />
        {!channel.isDm && (
          <>
            <span className="muted small">
              {channel.memberCount} member{channel.memberCount === 1 ? '' : 's'}
            </span>
            <button className="btn small" onClick={onAddPeople}>
              Add people
            </button>
            <button
              className="btn small"
              onClick={() => window.confirm(`Leave #${channel.name}?`) && run(onLeave)}
            >
              Leave
            </button>
          </>
        )}
      </header>

      <div className="messages" ref={listRef} onScroll={onScroll}>
        {state && !state.hasMore && !state.loading && (
          <div className="channel-intro">
            <h3>{channel.isDm ? title : `#${channel.name}`}</h3>
            <p className="muted">
              {channel.isDm
                ? `This is the beginning of your direct message history with ${title}.`
                : `This is the very beginning of #${channel.name}.${channel.topic ? ` ${channel.topic}` : ''}`}
            </p>
          </div>
        )}
        {state?.loading && <div className="loading-row">Loading…</div>}

        {items.map((m, i) => {
          const before = items[i - 1];
          const newDay = !before || !sameDay(before.createdAt, m.createdAt);
          const grouped =
            !newDay && before.userId === m.userId && m.createdAt - before.createdAt < GROUP_WINDOW;
          return (
            <Fragment key={m.id}>
              {newDay && (
                <div className="day-divider">
                  <span>{formatDay(m.createdAt)}</span>
                </div>
              )}
              <Message
                m={m}
                user={users[m.userId]}
                grouped={grouped}
                mine={m.userId === me.id}
                editing={editingId === m.id}
                onStartEdit={() => setEditingId(m.id)}
                onCancelEdit={() => setEditingId(null)}
                onSaveEdit={async (body) => {
                  if (body === m.body || (await run(() => onEdit(m.id, body)))) setEditingId(null);
                }}
                onDelete={() => window.confirm('Delete this message?') && run(() => onDelete(m.id))}
                onOpenDm={onOpenDm}
              />
            </Fragment>
          );
        })}
      </div>

      <div className="typing-row">{typingText(typingIds, users)}</div>
      {error && (
        <div className="composer-error" onClick={() => setError('')}>
          {error}
        </div>
      )}
      <Composer
        key={channel.id}
        placeholder={placeholder}
        draft={draft}
        onDraftChange={(text) => {
          onDraftChange(text);
          if (text) onTyping();
        }}
        onSend={async (text) => {
          nearBottom.current = true;
          onDraftChange('');
          if (!(await run(() => onSend(text)))) onDraftChange(text);
        }}
      />
    </section>
  );
}

function typingText(ids, users) {
  const names = ids.map((id) => users[id]?.name ?? 'Someone');
  if (!names.length) return ' ';
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return 'Several people are typing…';
}

function Message({ m, user, grouped, mine, editing, onStartEdit, onCancelEdit, onSaveEdit, onDelete, onOpenDm }) {
  const name = user?.name ?? m.userName;
  return (
    <div className={`msg ${grouped ? 'grouped' : ''} ${editing ? 'editing' : ''}`}>
      <div className="msg-gutter">
        {grouped ? (
          <span className="msg-hover-time">{formatTime(m.createdAt)}</span>
        ) : (
          <Avatar user={{ id: m.userId, name }} />
        )}
      </div>
      <div className="msg-main">
        {!grouped && (
          <div className="msg-head">
            <button className="msg-author" onClick={() => onOpenDm(m.userId)} title={`Message ${name}`}>
              {name}
            </button>
            <span className="msg-time" title={new Date(m.createdAt).toLocaleString()}>
              {formatTime(m.createdAt)}
            </span>
          </div>
        )}
        {editing ? (
          <EditBox initial={m.body} onCancel={onCancelEdit} onSave={onSaveEdit} />
        ) : (
          <div className="msg-body">
            {renderBody(m.body)}
            {m.editedAt && <span className="edited"> (edited)</span>}
          </div>
        )}
      </div>
      {mine && !editing && (
        <div className="msg-actions">
          <button onClick={onStartEdit}>Edit</button>
          <button className="danger" onClick={onDelete}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

function useAutosize(ref, value) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [ref, value]);
}

function EditBox({ initial, onCancel, onSave }) {
  const [text, setText] = useState(initial);
  const ref = useRef(null);
  useAutosize(ref, text);
  useEffect(() => {
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  return (
    <div className="edit-box">
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (text.trim()) onSave(text.trim());
          }
        }}
      />
      <div className="edit-actions">
        <button className="btn small" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn small primary" disabled={!text.trim()} onClick={() => onSave(text.trim())}>
          Save
        </button>
      </div>
    </div>
  );
}

function Composer({ placeholder, draft, onDraftChange, onSend }) {
  const ref = useRef(null);
  useAutosize(ref, draft);

  const send = () => {
    const text = draft.trim();
    if (text) onSend(text);
  };

  return (
    <div className="composer">
      <textarea
        ref={ref}
        rows={1}
        value={draft}
        placeholder={placeholder}
        autoFocus
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
      <button className="btn primary send" disabled={!draft.trim()} onClick={send} title="Send (Enter)">
        Send
      </button>
    </div>
  );
}
