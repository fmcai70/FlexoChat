import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Avatar, Modal } from './ui.jsx';
import { formatDay } from './util.js';

const STATUS_LABEL = { pending: 'Waiting for approval', active: 'Active', disabled: 'Disabled' };

/** Admin-only: approve sign-ups, disable accounts, change roles, reset passwords. */
export function ManagePeopleDialog({ me, onClose, refreshKey }) {
  const [accounts, setAccounts] = useState(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [tempPassword, setTempPassword] = useState(null); // { name, password }

  const load = useCallback(() => {
    api('/admin/accounts')
      .then((r) => setAccounts(r.accounts))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(load, [load, refreshKey]);

  async function act(account, path, { method = 'POST', body, confirmText } = {}) {
    if (confirmText && !window.confirm(confirmText)) return;
    setError('');
    setBusyId(account.id);
    try {
      const r = await api(`/admin/accounts/${account.id}${path}`, { method, body });
      if (r.temporaryPassword) setTempPassword({ name: account.name, password: r.temporaryPassword });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  const q = filter.trim().toLowerCase();
  const shown = (accounts ?? []).filter(
    (a) => !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q)
  );
  const pending = shown.filter((a) => a.status === 'pending');
  const others = shown.filter((a) => a.status !== 'pending');

  const row = (a) => {
    const self = a.id === me.id;
    const busy = busyId === a.id;
    return (
      <li key={a.id} className={`account-row ${a.status}`}>
        <Avatar user={a} size={34} />
        <div className="account-info">
          <div className="account-name">
            {a.name} {self && <span className="muted">(you)</span>}
            {a.role === 'admin' && <span className="tag">Admin</span>}
            {a.status !== 'active' && <span className={`tag ${a.status}`}>{STATUS_LABEL[a.status]}</span>}
          </div>
          <div className="account-email">
            {a.email}
            {a.title ? ` · ${a.title}` : ''} · joined {formatDay(a.createdAt)}
          </div>
        </div>
        <div className="account-actions">
          {a.status === 'pending' && (
            <>
              <button className="btn small primary" disabled={busy} onClick={() => act(a, '/approve')}>
                Approve
              </button>
              <button
                className="btn small"
                disabled={busy}
                onClick={() => act(a, '', { method: 'DELETE', confirmText: `Reject ${a.name}'s sign-up? Their request will be deleted.` })}
              >
                Reject
              </button>
            </>
          )}
          {a.status === 'active' && !self && (
            <>
              <button
                className="btn small"
                disabled={busy}
                onClick={() => act(a, '/role', { body: { role: a.role === 'admin' ? 'member' : 'admin' } })}
              >
                {a.role === 'admin' ? 'Remove admin' : 'Make admin'}
              </button>
              <button
                className="btn small"
                disabled={busy}
                onClick={() =>
                  act(a, '/reset-password', {
                    confirmText: `Reset ${a.name}'s password? You'll get a temporary password to give them.`,
                  })
                }
              >
                Reset password
              </button>
              <button
                className="btn small danger"
                disabled={busy}
                onClick={() =>
                  act(a, '/disable', {
                    confirmText: `Disable ${a.name}? They'll be signed out and can't sign in until re-enabled. Their messages stay.`,
                  })
                }
              >
                Disable
              </button>
            </>
          )}
          {a.status === 'disabled' && (
            <button className="btn small" disabled={busy} onClick={() => act(a, '/enable')}>
              Re-enable
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <Modal title="Manage people" onClose={onClose} wide>
      <div className="modal-body">
        <input
          className="search"
          placeholder="Search by name or email"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          autoFocus
        />
        {error && <div className="form-error">{error}</div>}
        {tempPassword && (
          <div className="form-notice temp-password">
            Temporary password for <b>{tempPassword.name}</b>: <code>{tempPassword.password}</code>
            <div className="muted">
              Give it to them in person or by phone. They should change it after signing in (⚙ next to their name).
            </div>
            <button className="btn small" onClick={() => setTempPassword(null)}>
              Done
            </button>
          </div>
        )}
        {!accounts ? (
          <div className="muted">Loading…</div>
        ) : (
          <>
            {pending.length > 0 && (
              <>
                <h3 className="account-heading">Waiting for approval ({pending.length})</h3>
                <ul className="account-list">{pending.map(row)}</ul>
              </>
            )}
            <h3 className="account-heading">Everyone ({others.length})</h3>
            <ul className="account-list">{others.map(row)}</ul>
          </>
        )}
      </div>
    </Modal>
  );
}

export function ChangePasswordDialog({ onClose }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (form.newPassword !== form.confirm) return setError("The new passwords don't match");
    setBusy(true);
    try {
      await api('/me/password', { method: 'POST', body: form });
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Change password" onClose={onClose}>
      {done ? (
        <div className="modal-body">
          <p>Your password has been changed.</p>
          <div className="modal-actions">
            <button className="btn primary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      ) : (
        <form className="modal-body form" onSubmit={submit}>
          <label>
            Current password
            <input type="password" value={form.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" required autoFocus />
          </label>
          <label>
            New password <span className="muted">(at least 8 characters)</span>
            <input type="password" value={form.newPassword} onChange={set('newPassword')} autoComplete="new-password" minLength={8} required />
          </label>
          <label>
            Confirm new password
            <input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" minLength={8} required />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy}>
              Change password
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
