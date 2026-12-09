import { useEffect, useRef, useState } from 'react';
import Message from './Message.jsx';
import Composer from './Composer.jsx';
import { isGrouped } from './ChannelView.jsx';

export default function ThreadPanel({
  me,
  channel,
  channelTitle,
  users,
  data, // { parent, replies, loading, error }
  highlightId,
  reactionEmojis,
  maxUploadMb,
  onClose,
  onSend,
  onEdit,
  onDelete,
  onToggleReaction,
  onOpenDm,
  onOpenImage,
}) {
  const listRef = useRef(null);
  const composerRef = useRef(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const replies = data?.replies ?? [];

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const target = highlightId && el.querySelector(`[data-id="${highlightId}"]`);
    if (target) target.scrollIntoView({ block: 'center' });
    else el.scrollTop = el.scrollHeight;
  }, [replies.length, highlightId]);

  useEffect(() => {
    const el = listRef.current;
    const onImageLoad = () => {
      if (!highlightId && el.scrollHeight - el.scrollTop - el.clientHeight < 300) el.scrollTop = el.scrollHeight;
    };
    el.addEventListener('load', onImageLoad, true);
    return () => el.removeEventListener('load', onImageLoad, true);
  }, [highlightId]);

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

  const common = {
    users,
    me,
    reactionEmojis,
    onToggleReaction: (id, emoji) => run(() => onToggleReaction(id, emoji)),
    onEdit: (id, body) => run(() => onEdit(id, body)),
    onDelete: (id) => window.confirm('Delete this message?') && run(() => onDelete(id)),
    onOpenDm,
    onOpenImage,
  };

  return (
    <aside
      className="side-panel"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        composerRef.current?.addFiles(e.dataTransfer.files);
      }}
    >
      {dragging && <div className="drop-overlay">Drop files to share in this thread</div>}
      <header className="panel-header">
        <div>
          <div className="panel-title">Thread</div>
          <div className="muted small">{channelTitle}</div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close thread">
          ×
        </button>
      </header>

      <div className="panel-scroll" ref={listRef}>
        {data?.error && <div className="form-error pad">{data.error}</div>}
        {data?.parent && (
          <>
            <Message m={data.parent} grouped={false} highlighted={data.parent.id === highlightId} {...common} />
            <div className="thread-divider">
              <span>
                {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
              </span>
            </div>
          </>
        )}
        {data?.loading && <div className="loading-row">Loading…</div>}
        {replies.map((m, i) => (
          <Message key={m.id} m={m} grouped={isGrouped(replies, i)} highlighted={m.id === highlightId} {...common} />
        ))}
      </div>

      {error && (
        <div className="composer-error" onClick={() => setError('')}>
          {error}
        </div>
      )}
      {data?.parent && channel && (
        <Composer
          ref={composerRef}
          channelId={channel.id}
          placeholder="Reply…"
          users={users}
          allowBroadcast={false}
          maxUploadMb={maxUploadMb}
          draft={draft}
          onDraftChange={setDraft}
          onSend={(body, fileIds) => run(() => onSend(body, fileIds))}
        />
      )}
    </aside>
  );
}
