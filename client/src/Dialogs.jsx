import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { Avatar, Modal, PresenceDot } from './ui.jsx';

export function NewChannelDialog({ onClose, onCreated }) {
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { channel } = await api('/channels', { method: 'POST', body: { name, topic, isPrivate } });
      onCreated(channel);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Create a channel" onClose={onClose}>
      <form className="modal-body form" onSubmit={submit}>
        <label>
          Name
          <div className="input-prefix">
            <span>#</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
              placeholder="e.g. production-floor"
              maxLength={80}
              autoFocus
              required
            />
          </div>
        </label>
        <label>
          Topic <span className="muted">(optional)</span>
          <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={250} />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
          <span>
            Make private — only people you add can see it
          </span>
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !name}>
            Create
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function BrowseDialog({ onClose, onOpen }) {
  const [channels, setChannels] = useState(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api('/channels/browse')
      .then((r) => setChannels(r.channels))
      .catch((err) => setError(err.message));
  }, []);

  const shown = (channels ?? []).filter((c) => c.name.includes(q.trim().toLowerCase()));

  async function join(c) {
    try {
      if (!c.joined) await api(`/channels/${c.id}/join`, { method: 'POST' });
      onOpen(c.id);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Modal title="Browse channels" onClose={onClose} wide>
      <div className="modal-body">
        <input className="search" placeholder="Search channels" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {error && <div className="form-error">{error}</div>}
        {!channels && !error && <div className="muted pad">Loading…</div>}
        <ul className="pick-list">
          {shown.map((c) => (
            <li key={c.id}>
              <div className="pick-main">
                <div className="pick-name"># {c.name}</div>
                <div className="muted small">
                  {c.memberCount} member{c.memberCount === 1 ? '' : 's'}
                  {c.topic ? ` · ${c.topic}` : ''}
                </div>
              </div>
              <button className={`btn small ${c.joined ? '' : 'primary'}`} onClick={() => join(c)}>
                {c.joined ? 'Open' : 'Join'}
              </button>
            </li>
          ))}
          {channels && !shown.length && <li className="muted">No channels match.</li>}
        </ul>
      </div>
    </Modal>
  );
}

function UserPicker({ users, exclude = new Set(), online, actionLabel, onPick, busyIds = new Set() }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(users)
      .filter((u) => !exclude.has(u.id))
      .filter((u) => !needle || u.name.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [users, exclude, q]);

  return (
    <>
      <input className="search" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className="pick-list">
        {list.map((u) => (
          <li key={u.id}>
            <Avatar user={u} size={32} />
            <div className="pick-main">
              <div className="pick-name">
                {u.name} {online && <PresenceDot online={online.has(u.id)} />}
              </div>
              <div className="muted small">{u.email}</div>
            </div>
            <button className="btn small primary" disabled={busyIds.has(u.id)} onClick={() => onPick(u.id)}>
              {actionLabel}
            </button>
          </li>
        ))}
        {!list.length && <li className="muted">No one matches.</li>}
      </ul>
    </>
  );
}

export function NewDmDialog({ users, online, onClose, onPick }) {
  return (
    <Modal title="New direct message" onClose={onClose} wide>
      <div className="modal-body">
        <UserPicker users={users} online={online} actionLabel="Message" onPick={onPick} />
      </div>
    </Modal>
  );
}

export function AddPeopleDialog({ channel, users, onClose }) {
  const [memberIds, setMemberIds] = useState(null);
  const [busy, setBusy] = useState(new Set());
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/channels/${channel.id}/members`)
      .then((r) => setMemberIds(new Set(r.userIds)))
      .catch((err) => setError(err.message));
  }, [channel.id]);

  async function add(userId) {
    setBusy((b) => new Set(b).add(userId));
    try {
      await api(`/channels/${channel.id}/members`, { method: 'POST', body: { userId } });
      setMemberIds((m) => new Set(m).add(userId));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(userId);
        return n;
      });
    }
  }

  return (
    <Modal title={`Add people to #${channel.name}`} onClose={onClose} wide>
      <div className="modal-body">
        {error && <div className="form-error">{error}</div>}
        {memberIds ? (
          <UserPicker users={users} exclude={memberIds} actionLabel="Add" onPick={add} busyIds={busy} />
        ) : (
          !error && <div className="muted pad">Loading…</div>
        )}
      </div>
    </Modal>
  );
}
