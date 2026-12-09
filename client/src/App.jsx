import { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import Auth from './Auth.jsx';
import Workspace from './Workspace.jsx';

export default function App() {
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(!!getToken());

  useEffect(() => {
    if (!getToken()) return;
    api('/me')
      .then((r) => setMe(r.user))
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="center-screen">Loading…</div>;

  if (!me)
    return (
      <Auth
        onAuth={(token, user) => {
          setToken(token);
          setMe(user);
        }}
      />
    );

  return (
    <Workspace
      me={me}
      onMeChange={setMe}
      onLogout={() => {
        setToken(null);
        setMe(null);
      }}
    />
  );
}
