import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clientUrls, isProd } from './config/env.js';
import sanitize from './middleware/sanitize.js';
import { notFound, errorHandler } from './middleware/error.js';
import auth from './routes/auth.js';
import restaurants from './routes/restaurants.js';
import complaints from './routes/complaints.js';
import admin from './routes/admin.js';
import { notifications, uploads, rules, stats, health } from './routes/misc.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), 'img-src': ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'], 'connect-src': ["'self'", ...clientUrls().map((u) => u.replace(/^http/, 'ws')), 'ws:', 'wss:'] } },
  }));
  const origins = clientUrls();
  app.use(cors({ origin: (o, cb) => cb(null, !o || origins.includes(o)) }));
  app.use(express.json({ limit: '100kb' }));
  app.use(sanitize);
  if (process.env.NODE_ENV !== 'test') app.use(morgan(isProd() ? 'combined' : 'dev'));

  app.use('/api/health', health);
  app.use('/api/auth', auth);
  app.use('/api/restaurants', restaurants);
  app.use('/api/complaints', complaints);
  app.use('/api/notifications', notifications);
  app.use('/api/uploads', uploads);
  app.use('/api/rules', rules);
  app.use('/api/stats', stats);
  app.use('/api/admin', admin);
  app.use('/api', notFound);

  // Single-service deployment: serve the built React app when it exists and SERVE_CLIENT=true.
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../frontend/dist');
  if (process.env.SERVE_CLIENT === 'true' && fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
