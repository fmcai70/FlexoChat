import jwt from 'jsonwebtoken';
import { loadSecret } from './db.js';
import { getUser, HttpError } from './store.js';

const SECRET = loadSecret();
const TOKEN_TTL = process.env.TOKEN_TTL || '30d';

export const signToken = (userId) => jwt.sign({ sub: String(userId) }, SECRET, { expiresIn: TOKEN_TTL });

/** Returns the user for a valid token, or null. Pending and disabled accounts are rejected. */
export function userFromToken(token) {
  if (!token) return null;
  try {
    const { sub } = jwt.verify(token, SECRET);
    const user = getUser(Number(sub));
    return user?.status === 'active' ? user : null;
  } catch {
    return null;
  }
}

export function requireAuth(req, _res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const user = userFromToken(token);
  if (!user) return next(new HttpError(401, 'Not signed in'));
  req.user = user;
  next();
}

export function requireAdmin(req, _res, next) {
  if (req.user?.role !== 'admin') return next(new HttpError(403, 'Admins only'));
  next();
}

/**
 * Small in-memory rate limiter (enough for a single server).
 * `key(req)` decides what is counted, e.g. the client IP or the email being tried.
 */
export function rateLimit({ windowMs, max, key, message }) {
  const hits = new Map();
  setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const k = key(req);
    if (!k) return next();
    const t = Date.now();
    let entry = hits.get(k);
    if (!entry || entry.reset < t) hits.set(k, (entry = { count: 0, reset: t + windowMs }));
    entry.count++;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.reset - t) / 1000)));
      return next(new HttpError(429, message || 'Too many attempts. Please wait a few minutes and try again.'));
    }
    next();
  };
}
