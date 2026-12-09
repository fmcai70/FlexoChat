import jwt from 'jsonwebtoken';
import { loadSecret } from './db.js';
import { getUser, HttpError } from './store.js';

const SECRET = loadSecret();
const TOKEN_TTL = process.env.TOKEN_TTL || '30d';

export const signToken = (userId) => jwt.sign({ sub: String(userId) }, SECRET, { expiresIn: TOKEN_TTL });

/** Returns the user for a valid token, or null. */
export function userFromToken(token) {
  if (!token) return null;
  try {
    const { sub } = jwt.verify(token, SECRET);
    return getUser(Number(sub)) ?? null;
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
