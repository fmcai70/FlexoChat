import { useState } from 'react';
import { APP_NAME } from './util.js';
import { Avatar, PresenceDot } from './ui.jsx';

export default function Sidebar({
  me,
  channels,
  users,
  online,
  activeId,
  onSelect,
  onSearch,
  onNewChannel,
  onBrowse,
  onNewDm,
  onLogout,
  isAdmin,
  pendingCount,
  onManagePeople,
  onChangePassword,
}) {
  const [notifPerm, setNotifPerm] = useState(() => ('Notification' in window ? Notification.permission : 'denied'));
  const [query, setQuery] = useState('');
  const regular = channels.filter((c) => !c.isDm);
  const dms = channels
    .filter((c) => c.isDm)
    .sort((a, b) => (users[a.dmUserId]?.name ?? '').localeCompare(users[b.dmUserId]?.name ?? ''));

  // Red badge: mentions in channels, any unread in DMs. Other unread channel messages just show bold.
  const item = (c, label, icon) => {
    const badge = c.isDm ? c.unread : c.mentions;
    return (
      <li key={c.id}>
        <button
          className={`side-item ${c.id === activeId ? 'active' : ''} ${c.unread || c.mentions ? 'unread' : ''}`}
          onClick={() => onSelect(c.id)}
        >
          <span className="side-icon">{icon}</span>
          <span className="side-label">{label}</span>
          {badge > 0 && <span className="badge">{badge > 99 ? '99+' : badge}</span>}
        </button>
      </li>
    );
  };

  return (
    <aside className="sidebar">
      <div className="side-header">
        <div className="side-logo">F</div>
        <span>{APP_NAME}</span>
      </div>

      <form
        className="side-search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch(query);
        }}
      >
        <input
          type="search"
          placeholder="Search messages"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search messages"
        />
      </form>

      <nav className="side-scroll">
        <div className="side-section">
          <div className="side-section-head">
            <span>Channels</span>
            <button className="icon-btn light" title="Create a channel" onClick={onNewChannel}>
              +
            </button>
          </div>
          <ul>{regular.map((c) => item(c, c.name, c.isPrivate ? '🔒' : '#'))}</ul>
          <button className="side-item subtle" onClick={onBrowse}>
            <span className="side-icon">⌕</span>
            <span className="side-label">Browse channels</span>
          </button>
        </div>

        <div className="side-section">
          <div className="side-section-head">
            <span>Direct messages</span>
            <button className="icon-btn light" title="New message" onClick={onNewDm}>
              +
            </button>
          </div>
          <ul>
            {dms.map((c) => {
              const u = users[c.dmUserId];
              const label = u ? (u.id === me.id ? `${u.name} (you)` : u.name) : 'Unknown user';
              return item(c, label, <PresenceDot online={online.has(c.dmUserId)} />);
            })}
          </ul>
        </div>
      </nav>

      {notifPerm === 'default' && (
        <button
          className="side-notif"
          onClick={() => Notification.requestPermission().then(setNotifPerm)}
        >
          🔔 Turn on desktop notifications
        </button>
      )}

      {isAdmin && (
        <button className="side-admin" onClick={onManagePeople}>
          👥 Manage people
          {pendingCount > 0 && <span className="badge">{pendingCount}</span>}
        </button>
      )}

      <div className="side-footer">
        <Avatar user={me} size={30} />
        <div className="side-me">
          <div className="side-me-name">{me.name}</div>
          <div className="side-me-email">{me.email}</div>
        </div>
        <button className="icon-btn light" title="Change password" onClick={onChangePassword}>
          ⚙
        </button>
        <button className="icon-btn light" title="Sign out" onClick={onLogout}>
          ⎋
        </button>
      </div>
    </aside>
  );
}
