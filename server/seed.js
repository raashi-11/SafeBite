import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import connectDB from './config/db.js';
import { User, Restaurant, RoutingRule, Region, DEFAULT_REGIONS } from './models/index.js';
import { bcryptRounds } from './config/env.js';

if (process.env.NODE_ENV === 'production') throw new Error('Demo seeding is for development only');
await connectDB();
async function account(email, fields) {
  const existing = await User.findOne({ email });
  if (existing) return existing;
  const password = randomBytes(18).toString('base64url') + '1a';
  const user = await User.create({ email, ...fields, password: await bcrypt.hash(password, bcryptRounds()) });
  console.log('New illustrative account', email, password);
  return user;
}
try {
  await account('admin@safebite.demo', { role: 'admin', name: 'Demo administrator' });
  await account('consumer@safebite.demo', { role: 'consumer', name: 'Demo consumer' });
  await account('central@safebite.demo', { role: 'officer', name: 'Central desk', officerCode: 'FSO-CEN', zone: 'Central', capacity: 20 });
  const prefixes = ['ABC', 'MNO', 'GHI', 'HUB', 'BEL', 'SHI', 'TUM'];
  for (const [index, zone] of DEFAULT_REGIONS.entries()) {
    await Region.updateOne({ name: zone }, { $setOnInsert: { name: zone } }, { upsert: true });
    const prefix = prefixes[index];
    const rest = await Restaurant.findOneAndUpdate({ prefix }, { $setOnInsert: { name: 'Illustrative Cafe · ' + zone, zone, city: zone, verified: true } }, { new: true, upsert: true });
    if (!rest.owner) {
      const email = index === 0 ? 'restaurant@safebite.demo' : prefix.toLowerCase() + '@safebite.demo';
      const owner = await account(email, { role: 'restaurant', name: 'Manager · ' + zone, restaurant: rest._id });
      if (String(owner.restaurant) !== String(rest._id)) throw new Error('Demo manager is already linked to another restaurant');
      rest.owner = owner._id;
      await rest.save();
    }
    const officers = [];
    for (const kind of ['primary', 'backup']) {
      officers.push(await account(kind + '-' + prefix.toLowerCase() + '@safebite.demo', {
        role: 'officer', name: zone + ' ' + kind, officerCode: prefix + '-' + kind, zone, capacity: 3
      }));
    }
    await RoutingRule.updateOne({ prefix }, { $setOnInsert: { zone, primaryOfficer: officers[0]._id, backupOfficer: officers[1]._id } }, { upsert: true });
  }
} finally {
  await mongoose.disconnect();
}
