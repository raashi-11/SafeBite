// Shared test helpers. Tests run against a DEDICATED database whose name must end in "_test".
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'unit-test-jwt-secret-0123456789-abcdefghijklmnopqrstuvwxyz';
process.env.BCRYPT_ROUNDS = '4';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.CLOUDINARY_CLOUD_NAME = ''; process.env.CLOUDINARY_API_KEY = ''; process.env.CLOUDINARY_API_SECRET = '';

import mongoose from 'mongoose';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import { User, Restaurant, RoutingRule, Complaint } from '../models/index.js';

export function testUri(name) {
  const base = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/safebite_test';
  const u = new URL(base);
  u.pathname = `/safebite_${name}_test`;
  return u.toString();
}
export async function probe(name = 'probe') {
  try { const c = await mongoose.createConnection(testUri(name), { serverSelectionTimeoutMS: 2500 }).asPromise(); await c.close(); return true; } catch { return false; }
}
export async function setup(name) {
  const uri = testUri(name);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  if (!mongoose.connection.name.endsWith('_test')) throw new Error('Refusing to run: test database name must end with _test');
  await mongoose.connection.dropDatabase();
  for (const m of Object.values(mongoose.models)) await m.syncIndexes();
  return createApp();
}
export async function teardown() {
  if (mongoose.connection.name?.endsWith('_test')) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

export const api = (app) => {
  const go = (m, url, body, token) => { let r = request(app)[m](url); if (token) r = r.set('Authorization', `Bearer ${token}`); return body === undefined ? r : r.send(body); };
  return { get: (u, t) => go('get', u, undefined, t), post: (u, b, t) => go('post', u, b ?? {}, t), patch: (u, b, t) => go('patch', u, b ?? {}, t), put: (u, b, t) => go('put', u, b ?? {}, t), del: (u, t) => go('delete', u, undefined, t) };
};

let n = 0;
export async function mkUser(role = 'consumer', o = {}) {
  n += 1;
  const user = await User.create({ name: o.name || `${role} ${n}`, email: o.email || `${role}${n}@t.test`, password: await bcrypt.hash(o.password || 'Passw0rd!x', 4), role, zone: o.zone || 'Central', officerCode: o.officerCode, capacity: o.capacity ?? (role === 'officer' ? 3 : 3), availability: o.availability ?? true, active: o.active ?? true, restaurant: o.restaurant });
  return { user, token: signToken(user), password: o.password || 'Passw0rd!x' };
}
export async function mkRestaurant(prefix, name = `Resto ${prefix}`, zone = 'Zone 1') {
  const owner = await mkUser('restaurant', { name: `Owner ${prefix}` });
  const restaurant = await Restaurant.create({ name, prefix, city: 'Bengaluru', address: '1 Test Road', contactEmail: `${prefix.toLowerCase()}@t.test`, owner: owner.user._id, zone, verified: true });
  owner.user.restaurant = restaurant._id; await owner.user.save();
  return { restaurant, owner };
}
export async function mkRule(prefix, zone, primary, backup) {
  return RoutingRule.create({ prefix, zone, primaryOfficer: primary._id, backupOfficer: backup._id, active: true });
}
export const body = (restaurant, extra = {}) => ({ incidentAt: new Date(Date.now() - 60000).toISOString(), restaurant: String(restaurant._id), description: `The food had a glass piece ${Math.random().toString(36).slice(2)}`, ...extra });
export async function backdate(complaintId, hours) {
  await Complaint.collection.updateOne({ complaintId }, { $set: { createdAt: new Date(Date.now() - hours * 3600000) } });
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
