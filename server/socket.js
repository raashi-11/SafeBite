import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { User } from './models/index.js';
import { getJwtSecret, clientUrls } from './config/env.js';
import { setIO, userRoom } from './services/notify.js';

/** Real-time notifications. Each socket authenticates with the JWT and may only join its own room. */
export function attachSocket(httpServer) {
  const io = new Server(httpServer, { cors: { origin: clientUrls() } });
  io.use(async (socket, next) => {
    try {
      const payload = jwt.verify(socket.handshake.auth?.token || '', getJwtSecret(), { algorithms: ['HS256'] });
      const u = await User.findById(payload.id).select('active tokenVersion passwordChangedAt');
      if (!u?.active) return next(new Error('unauthorized'));
      if ((payload.version || 0) !== (u.tokenVersion || 0) || (u.passwordChangedAt && Math.floor(+u.passwordChangedAt / 1000) > payload.iat)) return next(new Error('unauthorized'));
      socket.data.expiresAt = payload.exp * 1000;
      socket.data.userId = String(u._id);
      socket.data.version = u.tokenVersion || 0;
      next();
    } catch { next(new Error('unauthorized')); }
  });
  io.on('connection', (socket) => socket.join(userRoom(socket.data.userId)));
  setIO(io);
  return io;
}
