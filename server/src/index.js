import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { createApiRouter } from './routes.js';
import { setupSocket } from './socket.js';
import { db } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
// Production listens on 127.0.0.1 only (Caddy in front); leave unset to listen everywhere.
const HOST = process.env.HOST || undefined;

const app = express();
app.disable('x-powered-by');
// Trust the reverse proxy on this machine (Caddy / Codespaces) so req.ip is the real visitor.
// TRUST_PROXY accepts true/false, a hop count, or addresses/names like "loopback, 10.0.0.0/8".
const trustProxy = (v = 'loopback') => (v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? Number(v) : v);
app.set('trust proxy', trustProxy(process.env.TRUST_PROXY));

app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  next();
});
app.use(express.json({ limit: '100kb' }));

// Health check for monitoring: confirms the app and database respond.
app.get('/healthz', (_req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 256 * 1024 });

app.use('/api', createApiRouter(io));
setupSocket(io);

// In production, serve the built React app from client/dist.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const dist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(dist)) {
  app.use((_req, res, next) => {
    res.set('Content-Security-Policy', CSP);
    next();
  });
  app.use(
    express.static(dist, {
      // Hashed asset files never change; index.html must always be fresh.
      setHeaders: (res, file) =>
        res.set('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    })
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
}

server.listen(PORT, HOST, () => {
  console.log(`Flexo Chat server listening on http://${HOST || 'localhost'}:${PORT}`);
});

// Finish in-flight work on restart (systemd sends SIGTERM).
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    io.close();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
