import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatDay } from './util.js';
import { PresenceDot } from './ui.jsx';
import Message from './Message.jsx';
import Composer from './Composer.jsx';

const GROUP_WINDOW = 5 * 60 * 1000;
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

/** Should message i be visually grouped under the previous one? */
export function isGrouped(items, i) {
  const before = items[i - 1];
  const m = items[i];
  return (
    !!before &&
    sameDay(before.createdAt, m.createdAt) &&
    before.userId === m.userId &&
    !before.deleted &&
    !before.replyCount &&
    m.createdAt - before.createdAt < GROUP_WINDOW
  );
}

export default function ChannelView({
  me,
  channel,
  title,
  users,
  online,
  state,
  typingIds,
  highlightId,
  reactionEmojis,
  maxUploadMb,
  draft,
  onDraftChange,
  onLoadOlder,
  onLoadNewer,
  onJumpToLatest,
  onSend,
  onEdit,
  onDelete,
  onToggleReaction,
  onReply,
  onTyping,
  onSetTopic,
  onAddPeople,
  onLeave,
  onOpenDm,
  onOpenImage,
}) {
  const items = state?.items ?? [];
  const listRef = useRef(null);
  const composerRef = useRef(null);
  const nearBottom = useRef(!highlightId);
  const prev = useRef({ firstId: null, height: 0 });
  const scrolledTo = useRef(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);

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

  // Images change height after they load; stay pinned to the bottom if we were there.
  useEffect(() => {
    const el = listRef.current;
    const onImageLoad = () => {
      if (nearBottom.current) el.scrollTop = el.scrollHeight;
      prev.current.height = el.scrollHeight;
    };
    el.addEventListener('load', onImageLoad, true); // capture: load events don't bubble
    return () => el.removeEventListener('load', onImageLoad, true);
  }, []);

  // Jumping to a search result: scroll it into view once it's loaded.
  useEffect(() => {
    if (!highlightId || scrolledTo.current === highlightId) return;
    const node = listRef.current?.querySelector(`[data-id="${highlightId}"]`);
    if (!node) return;
    nearBottom.current = false;
    node.scrollIntoView({ block: 'center' });
    prev.current.height = listRef.current.scrollHeight;
    scrolledTo.current = highlightId;
  }, [highlightId, items]);

  function onScroll() {
    const el = listRef.current;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottom.current = fromBottom < 80 && !state?.hasNewer;
    prev.current.height = el.scrollHeight;
    if (state?.loading || !items.length) return;
    if (el.scrollTop < 80 && state.hasMore) onLoadOlder(items[0].id);
    else if (fromBottom < 80 && state.hasNewer) onLoadNewer(items.at(-1).id);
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
    <section
      className="channel"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        composerRef.current?.addFiles(e.dataTransfer.files);
      }}
    >
      {dragging && <div className="drop-overlay">Drop files to share in {channel.isDm ? title : `#${channel.name}`}</div>}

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
        {dmUser && <span className="ch-topic static">{dmUser.title || dmUser.email}</span>}
        <div className="spacer" />
        {!channel.isDm && (
          <>
            <span className="muted small">
              {channel.memberCount} member{channel.memberCount === 1 ? '' : 's'}
            </span>
            <button className="btn small" onClick={onAddPeople}>
              Add people
            </button>
            <button className="btn small" onClick={() => window.confirm(`Leave #${channel.name}?`) && run(onLeave)}>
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
          return (
            <Fragment key={m.id}>
              {newDay && (
                <div className="day-divider">
                  <span>{formatDay(m.createdAt)}</span>
                </div>
              )}
              <Message
                m={m}
                users={users}
                me={me}
                grouped={isGrouped(items, i)}
                highlighted={m.id === highlightId}
                reactionEmojis={reactionEmojis}
                onReply={onReply}
                onToggleReaction={(id, emoji) => run(() => onToggleReaction(id, emoji))}
                onEdit={(id, body) => run(() => onEdit(id, body))}
                onDelete={(id) => window.confirm('Delete this message?') && run(() => onDelete(id))}
                onOpenDm={onOpenDm}
                onOpenImage={onOpenImage}
              />
            </Fragment>
          );
        })}
      </div>

      {state?.hasNewer && (
        <button
          className="jump-latest"
          onClick={() => {
            nearBottom.current = true;
            onJumpToLatest();
          }}
        >
          Jump to latest messages ↓
        </button>
      )}

      <div className="typing-row">{typingText(typingIds, users)}</div>
      {error && (
        <div className="composer-error" onClick={() => setError('')}>
          {error}
        </div>
      )}
      <Composer
        key={channel.id}
        ref={composerRef}
        channelId={channel.id}
        placeholder={placeholder}
        users={users}
        allowBroadcast={!channel.isDm}
        maxUploadMb={maxUploadMb}
        draft={draft}
        onDraftChange={onDraftChange}
        onTyping={onTyping}
        onSend={async (body, fileIds) => {
          nearBottom.current = true;
          if (state?.hasNewer) onJumpToLatest();
          return run(() => onSend(body, fileIds));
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
