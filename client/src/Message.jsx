import { useEffect, useRef, useState } from 'react';
import { formatTime } from './util.js';
import { Avatar } from './ui.jsx';
import { fileIcon, formatSize, fromTokens, isImage, mentionsMe, renderBody, toTokens } from './format.jsx';

/**
 * One message row. Used in channels and in the thread panel.
 * `onReply` is omitted inside threads (no nested threads).
 */
export default function Message({
  m,
  users,
  me,
  grouped,
  highlighted,
  reactionEmojis,
  onReply,
  onToggleReaction,
  onEdit,
  onDelete,
  onOpenDm,
  onOpenImage,
}) {
  const [editing, setEditing] = useState(false);
  const [picker, setPicker] = useState(false);
  const actionsRef = useRef(null);
  const user = users[m.userId];

  // Close the emoji picker on an outside click or Escape.
  useEffect(() => {
    if (!picker) return;
    const onDown = (e) => !actionsRef.current?.contains(e.target) && setPicker(false);
    const onKey = (e) => e.key === 'Escape' && setPicker(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [picker]);
  const name = user?.name ?? m.userName;
  const mine = m.userId === me.id;

  const classes = ['msg'];
  if (grouped) classes.push('grouped');
  if (editing) classes.push('editing');
  if (highlighted) classes.push('highlight');
  if (!m.deleted && mentionsMe(m, me.id)) classes.push('mentions-me');

  return (
    <div className={classes.join(' ')} data-id={m.id}>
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

        {m.deleted ? (
          <div className="msg-body deleted">This message was deleted.</div>
        ) : editing ? (
          <EditBox
            initial={fromTokens(m.body, users)}
            allowEmpty={m.files.length > 0}
            onCancel={() => setEditing(false)}
            onSave={async (text) => {
              const body = toTokens(text, users);
              if (body === m.body || (await onEdit(m.id, body))) setEditing(false);
            }}
          />
        ) : (
          m.body && (
            <div className="msg-body">
              {renderBody(m.body, users, me.id, onOpenDm)}
              {m.editedAt && <span className="edited"> (edited)</span>}
            </div>
          )
        )}

        {!m.deleted && m.files.length > 0 && <Attachments files={m.files} onOpenImage={onOpenImage} />}

        {!m.deleted && m.reactions.length > 0 && (
          <div className="reactions">
            {m.reactions.map((r) => (
              <button
                key={r.emoji}
                className={`reaction ${r.userIds.includes(me.id) ? 'mine' : ''}`}
                title={r.userIds.map((id) => (id === me.id ? 'You' : users[id]?.name ?? 'Someone')).join(', ')}
                onClick={() => onToggleReaction(m.id, r.emoji)}
              >
                <span>{r.emoji}</span> {r.userIds.length}
              </button>
            ))}
          </div>
        )}

        {onReply && m.replyCount > 0 && (
          <button className="thread-summary" onClick={() => onReply(m)}>
            <span className="thread-avatars">
              {m.replyUserIds.slice(0, 3).map((id) => (
                <Avatar key={id} user={{ id, name: users[id]?.name }} size={20} />
              ))}
            </span>
            <span className="thread-count">
              {m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'}
            </span>
            {m.lastReplyAt && <span className="muted small">Last reply {formatTime(m.lastReplyAt)}</span>}
          </button>
        )}
      </div>

      {!m.deleted && !editing && (
        <div className={`msg-actions ${picker ? 'open' : ''}`} ref={actionsRef}>
          <button title="Add reaction" onClick={() => setPicker((p) => !p)}>
            😊
          </button>
          {onReply && (
            <button title="Reply in thread" onClick={() => onReply(m)}>
              💬 Reply
            </button>
          )}
          {mine && <button onClick={() => setEditing(true)}>Edit</button>}
          {mine && (
            <button className="danger" onClick={() => onDelete(m.id)}>
              Delete
            </button>
          )}
          {picker && (
            <div className="emoji-picker">
              {reactionEmojis.map((e) => (
                <button
                  key={e}
                  onClick={() => {
                    onToggleReaction(m.id, e);
                    setPicker(false);
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Attachments({ files, onOpenImage }) {
  const images = files.filter((f) => isImage(f.mime));
  const others = files.filter((f) => !isImage(f.mime));
  return (
    <div className="attachments">
      {images.length > 0 && (
        <div className="att-images">
          {images.map((f) => (
            <button key={f.id} className="att-image" onClick={() => onOpenImage(f)} title={f.name}>
              <img src={f.url} alt={f.name} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {others.map((f) => (
        <a key={f.id} className="att-file" href={f.url} download={f.name} target="_blank" rel="noreferrer">
          <span className="att-icon">{fileIcon(f.name)}</span>
          <span className="att-meta">
            <span className="att-name">{f.name}</span>
            <span className="muted small">{formatSize(f.size)}</span>
          </span>
          <span className="att-dl">⬇</span>
        </a>
      ))}
    </div>
  );
}

function EditBox({ initial, allowEmpty, onCancel, onSave }) {
  const [text, setText] = useState(initial);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useEffect(() => {
    const el = ref.current;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const canSave = allowEmpty || text.trim();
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
            if (canSave) onSave(text.trim());
          }
        }}
      />
      <div className="edit-actions">
        <button className="btn small" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn small primary" disabled={!canSave} onClick={() => onSave(text.trim())}>
          Save
        </button>
      </div>
    </div>
  );
}
