import { Avatar } from './ui.jsx';
import { formatDay, formatTime } from './util.js';
import { plainText } from './format.jsx';

const HL = /([\u0001][^\u0002]*[\u0002])/;

function Snippet({ text, users }) {
  return plainText(text, users)
    .split(HL)
    .map((part, i) =>
      part.startsWith('\u0001') ? <mark key={i}>{part.slice(1, -1)}</mark> : <span key={i}>{part}</span>
    );
}

export default function SearchPanel({ search, channels, users, onClose, onOpen }) {
  const { query, results, loading, error } = search;

  const where = (r) => {
    if (!r.isDm) return `#${r.channelName}`;
    const ch = channels.find((c) => c.id === r.channelId);
    return `DM with ${users[ch?.dmUserId]?.name ?? 'someone'}`;
  };

  return (
    <aside className="side-panel">
      <header className="panel-header">
        <div>
          <div className="panel-title">Search</div>
          <div className="muted small">“{query}”</div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close search">
          ×
        </button>
      </header>
      <div className="panel-scroll">
        <p className="muted small pad-x">
          Tip: narrow results with <code>in:#sales</code> or <code>from:@maria</code>.
        </p>
        {loading && <div className="loading-row">Searching…</div>}
        {error && <div className="form-error pad-x">{error}</div>}
        {!loading && !error && results.length === 0 && <div className="muted pad-x">No messages found.</div>}
        {!loading && results.length > 0 && (
          <div className="muted small pad-x">
            {results.length === 50 ? 'Showing the 50 most recent matches' : `${results.length} result${results.length === 1 ? '' : 's'}`}
          </div>
        )}
        <ul className="search-results">
          {results.map((r) => (
            <li key={r.id}>
              <button onClick={() => onOpen(r)}>
                <div className="sr-where">
                  {where(r)}
                  {r.parentId ? ' · in a thread' : ''} · {formatDay(r.createdAt)} {formatTime(r.createdAt)}
                </div>
                <div className="sr-msg">
                  <Avatar user={{ id: r.userId, name: r.userName }} size={28} />
                  <div>
                    <div className="sr-name">{users[r.userId]?.name ?? r.userName}</div>
                    <div className="sr-text">
                      <Snippet text={r.snippet} users={users} />
                    </div>
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
