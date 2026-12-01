import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import connectDB from './config/db.js';
import { User, Restaurant, RoutingRule } from './models/index.js';

if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
  console.error('Refusing to seed demo accounts in production. Use `npm run create-admin` instead.');
  process.exit(1);
}
if (!process.env.MONGODB_URI) { console.error('MONGODB_URI is not set (see server/.env.example).'); process.exit(1); }
await connectDB();
const rounds = Number(process.env.BCRYPT_ROUNDS || 12);
// DEVELOPMENT-ONLY demo accounts. Never use these credentials in a deployed environment.
const rows = [
  ['Admin', 'admin@safebite.demo', 'Admin@12345', 'admin', 'Central', undefined],
  ['Demo Consumer', 'consumer@safebite.demo', 'User@12345', 'consumer', 'Central', undefined],
  ['Demo Restaurant', 'restaurant@safebite.demo', 'Rest@12345', 'restaurant', 'Zone 1', undefined],
  ['Officer Zone 1', 'officer1@safebite.demo', 'Officer@12345', 'officer', 'Zone 1', 'FSO-01'],
  ['Backup Zone 1', 'backup1@safebite.demo', 'Officer@12345', 'officer', 'Zone 1', 'FSO-05'],
  ['Officer Zone 2', 'officer2@safebite.demo', 'Officer@12345', 'officer', 'Zone 2', 'FSO-02'],
  ['Backup Zone 2', 'backup2@safebite.demo', 'Officer@12345', 'officer', 'Zone 2', 'FSO-06'],
  ['Officer Zone 3', 'officer3@safebite.demo', 'Officer@12345', 'officer', 'Zone 3', 'FSO-03'],
  ['Backup Zone 3', 'backup3@safebite.demo', 'Officer@12345', 'officer', 'Zone 3', 'FSO-07'],
  ['Officer Zone 4', 'officer4@safebite.demo', 'Officer@12345', 'officer', 'Zone 4', 'FSO-04'],
  ['Backup Zone 4', 'backup4@safebite.demo', 'Officer@12345', 'officer', 'Zone 4', 'FSO-08'],
  ['Central Desk', 'central@safebite.demo', 'Officer@12345', 'officer', 'Central', 'FSO-CEN'],
];
const users = {};
for (const [name, email, password, role, zone, officerCode] of rows) {
  let u = await User.findOne({ email });
  if (!u) u = await User.create({ name, email, password: await bcrypt.hash(password, rounds), role, zone, officerCode, capacity: zone === 'Central' ? 20 : 3 });
  users[email] = u;
}
const demoRestaurants = [
  ['ABC', 'Demo Garden Restaurant', 'Bengaluru', 'Zone 1', 'restaurant@safebite.demo'],
  ['GHI', 'Spice Route Kitchen', 'Bengaluru', 'Zone 2', null],
  ['MNO', 'Lakeview Bakery', 'Mysuru', 'Zone 3', null],
];
for (const [prefix, name, city, zone, ownerEmail] of demoRestaurants) {
  let r = await Restaurant.findOne({ prefix });
  if (!r) r = await Restaurant.create({ name, prefix, address: `${city}, Karnataka`, city, contactEmail: ownerEmail || `contact@${prefix.toLowerCase()}.demo`, owner: ownerEmail ? users[ownerEmail]._id : undefined, zone, verified: true });
  if (ownerEmail) await User.updateOne({ _id: users[ownerEmail]._id }, { restaurant: r._id });
}
const maps = [['AAA', 'Zone 1', 1], ['ABC', 'Zone 1', 1], ['DEF', 'Zone 1', 1], ['GHI', 'Zone 2', 2], ['JKL', 'Zone 2', 2], ['MNO', 'Zone 3', 3], ['PQR', 'Zone 3', 3], ['STU', 'Zone 4', 4], ['VWX', 'Zone 4', 4]];
for (const [prefix, zone, n] of maps) {
  await RoutingRule.updateOne({ prefix }, { prefix, zone, primaryOfficer: users[`officer${n}@safebite.demo`]._id, backupOfficer: users[`backup${n}@safebite.demo`]._id, active: true }, { upsert: true });
}
console.log('Demo users, restaurants and routing rules are ready (existing records preserved). DEVELOPMENT ONLY:');
console.log('  admin@safebite.demo / Admin@12345\n  consumer@safebite.demo / User@12345\n  restaurant@safebite.demo / Rest@12345\n  officer1@safebite.demo / Officer@12345');
await mongoose.disconnect();
