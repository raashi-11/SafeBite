import jwt from 'jsonwebtoken';
import { User } from '../models/index.js';
import { getJwtSecret } from '../config/env.js';

export const signToken = (u) => jwt.sign({ id: String(u._id), version: u.tokenVersion || 0 }, getJwtSecret(), { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

export async function protect(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) return res.status(401).json({ message: 'Authentication required' });
    let payload;
    try { payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }); }
    catch (e) { return res.status(401).json({ message: 'Invalid or expired token' }); }
    const user = await User.findById(payload.id).select('-password');
    if (!user || !user.active) return res.status(401).json({ message: 'Account unavailable' });
    if (user.passwordChangedAt && Math.floor(+user.passwordChangedAt / 1000) > payload.iat) {
      return res.status(401).json({ message: 'Session expired after password change; please sign in again' });
    }
    if ((payload.version || 0) !== (user.tokenVersion || 0)) return res.status(401).json({ message: 'Session revoked; please sign in again' });
    req.user = user;
    next();
  } catch (e) { next(e); }
}

export const allow = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : res.status(403).json({ message: 'You do not have permission to perform this action' });
