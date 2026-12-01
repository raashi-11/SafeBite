// Securely provision an administrator:  ADMIN_EMAIL=you@x.com ADMIN_PASSWORD='Strong#Pass1' ADMIN_NAME='Your Name' npm run create-admin
import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import connectDB from '../config/db.js';
import { User } from '../models/index.js';
import * as v from '../utils/validate.js';

try {
  const email = v.email(process.env.ADMIN_EMAIL), pw = v.password(process.env.ADMIN_PASSWORD), name = v.text(process.env.ADMIN_NAME || 'Administrator', { min: 2, max: 100, required: true });
  await connectDB();
  if (await User.exists({ email })) throw new Error('A user with that email already exists');
  await User.create({ name, email, password: await bcrypt.hash(pw, Number(process.env.BCRYPT_ROUNDS || 12)), role: 'admin', zone: 'Central' });
  console.log(`Administrator ${email} created.`);
} catch (e) { console.error('Failed:', e.message); process.exitCode = 1; }
await mongoose.disconnect();
