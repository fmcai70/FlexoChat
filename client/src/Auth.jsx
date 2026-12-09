import { useEffect, useState } from 'react';
import { api } from './api.js';
import { APP_NAME } from './util.js';

export default function Auth({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [domain, setDomain] = useState(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api('/config')
      .then((c) => setDomain(c.allowedEmailDomain))
      .catch(() => {});
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const path = mode === 'login' ? '/auth/login' : '/auth/register';
      const res = await api(path, { method: 'POST', body: form });
      if (res.pending) {
        setMode('login');
        setForm((f) => ({ ...f, password: '' }));
        setNotice(`Thanks, ${form.name.split(' ')[0]}! ${res.message} You can sign in once you're approved.`);
        return;
      }
      onAuth(res.token, res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const isLogin = mode === 'login';

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo">F</div>
        <h1>{isLogin ? `Sign in to ${APP_NAME}` : `Join ${APP_NAME}`}</h1>
        {!isLogin && (
          <label>
            Full name
            <input value={form.name} onChange={set('name')} autoComplete="name" required autoFocus />
          </label>
        )}
        <label>
          Work email
          <input
            type="email"
            value={form.email}
            onChange={set('email')}
            autoComplete="email"
            placeholder={domain ? `you@${domain}` : 'you@company.com'}
            required
            autoFocus={isLogin}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={form.password}
            onChange={set('password')}
            autoComplete={isLogin ? 'current-password' : 'new-password'}
            minLength={isLogin ? undefined : 8}
            required
          />
        </label>
        {notice && <div className="form-notice">{notice}</div>}
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary wide" disabled={busy}>
          {busy ? 'Please wait…' : isLogin ? 'Sign in' : 'Create account'}
        </button>
        <p className="auth-switch">
          {isLogin ? 'New here?' : 'Already have an account?'}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(isLogin ? 'register' : 'login');
              setError('');
              setNotice('');
            }}
          >
            {isLogin ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </form>
    </div>
  );
}
