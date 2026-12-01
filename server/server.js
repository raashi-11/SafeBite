import 'dotenv/config';
import http from 'node:http';
import { validateEnv } from './config/env.js';
import connectDB from './config/db.js';
import { createApp } from './app.js';
import { attachSocket } from './socket.js';

const errors = validateEnv();
if (errors.length) {
  console.error('\nSafeBite cannot start. Fix server/.env:\n' + errors.map((e) => `  - ${e}`).join('\n') + '\n');
  process.exit(1);
}
await connectDB();
console.log('MongoDB connected');
const server = http.createServer(createApp());
attachSocket(server);
const port = process.env.PORT || 5000;
server.listen(port, () => console.log(`SafeBite API listening on http://localhost:${port}`));
