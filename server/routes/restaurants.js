import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { bcryptRounds } from '../config/env.js';
import { Restaurant, Complaint, User } from '../models/index.js';
import { protect, allow } from '../middleware/auth.js';
import { asyncHandler, bad, HttpError } from '../utils/http.js';
import * as v from '../utils/validate.js';
import { escapeRegex } from '../utils/rules.js';
import { logActivity } from '../services/notify.js';

const r = Router();
r.use(protect);

const ADMIN_EDITABLE = ['name', 'address', 'city', 'contactEmail', 'phone', 'zone', 'verified'];
const OWNER_EDITABLE = ['address', 'city', 'contactEmail', 'phone'];

function pick(body, fields) {
  const out = {};
  for (const f of fields) {
    if (body[f] === undefined) continue;
    if (f === 'verified') out[f] = v.bool(body[f]);
    else if (f === 'contactEmail') out[f] = v.email(body[f]);
    else if (f === 'phone') out[f] = v.phone(body[f]);
    else if (f === 'name') out[f] = v.text(body[f], { label: 'Name', min: 2, max: 120, required: true });
    else out[f] = v.text(body[f], { label: f, max: 250 });
  }
  return out;
}

r.get('/', asyncHandler(async (req, res) => {
  const q = req.query, filter = {};
  const pg = v.paging(q, { limit: 50, max: 200 });
  if (req.user.role === 'restaurant') filter._id = req.user.restaurant;
  else if (req.user.role === 'admin') {
    const st = v.oneOf(q.status, ['active', 'inactive', 'all'], 'status') || 'active';
    if (st !== 'all') filter.active = st === 'active';
  } else filter.active = true;
  if (q.search !== undefined) {
    const s = v.text(q.search, { label: 'search', max: 100 });
    if (s) { const re = new RegExp(escapeRegex(s), 'i'); filter.$or = [{ name: re }, { prefix: re }, { city: re }]; }
  }
  const [items, total] = await Promise.all([
    Restaurant.find(filter).sort('name').skip(pg.skip).limit(pg.limit).lean(),
    Restaurant.countDocuments(filter),
  ]);
  const shaped = req.user.role === 'admin' ? items : items.map(({ _id, name, prefix, city, zone, address, phone, contactEmail, active }) => ({ _id, name, prefix, city, zone, address, phone, contactEmail, active }));
  res.json(v.pageResult(shaped, total, pg));
}));

r.patch('/me', allow('restaurant'), asyncHandler(async (req, res) => {
  const upd = pick(req.body || {}, OWNER_EDITABLE);
  const rest = await Restaurant.findByIdAndUpdate(req.user.restaurant, upd, { new: true, runValidators: true });
  if (!rest) throw new HttpError(404, 'Restaurant not found');
  res.json(rest);
}));

r.post('/', allow('admin'), asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (typeof b.prefix !== 'string' || !/^[A-Za-z]{3}$/.test(b.prefix)) throw bad('Prefix must be exactly three letters');
  const data = { ...pick(b, ADMIN_EDITABLE), prefix: b.prefix.toUpperCase() };
  if (!data.name) throw bad('Name is required');
  let manager;
  {
    manager = { name: v.text(b.managerName, { label: 'Manager name', min: 2, max: 100, required: true }), email: v.email(b.managerEmail), password: await bcrypt.hash(v.password(b.managerPassword), bcryptRounds()), role: 'restaurant' };
  }
  let rest, owner;
  try {
    rest = await Restaurant.create(data);
    if (manager) { owner = await User.create({ ...manager, restaurant: rest._id }); rest.owner = owner._id; await rest.save(); }
  } catch (e) {
    if (owner) await User.deleteOne({ _id: owner._id });
    if (rest) await Restaurant.deleteOne({ _id: rest._id });
    throw e;
  }
  await logActivity(req.user, 'created', 'Restaurant', rest._id, rest.prefix);
  res.status(201).json(rest);
}));

r.post('/:id/account', allow('admin'), asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'restaurant id');
  const rest = await Restaurant.findById(req.params.id);
  if (!rest) throw new HttpError(404, 'Restaurant not found');
  const b = req.body || {};
  const fields = { name: v.text(b.name, { min: 2, max: 100, required: true }), email: v.email(b.email), password: await bcrypt.hash(v.password(b.password), bcryptRounds()), role: 'restaurant', restaurant: rest._id };
  const claim = await Restaurant.updateOne({ _id: rest._id, owner: null }, { owner: req.user._id });
  if (!claim.modifiedCount) throw new HttpError(409, 'Restaurant already has an account');
  let u;
  try { u = await User.create(fields); await Restaurant.updateOne({ _id: rest._id }, { owner: u._id }); }
  catch (e) { if (u) await User.deleteOne({ _id: u._id }); await Restaurant.updateOne({ _id: rest._id, owner: req.user._id }, { $unset: { owner: 1 } }); throw e; }
  await logActivity(req.user, 'restaurant_account_created', 'Restaurant', rest._id, u.email);
  res.status(201).json({ id: u._id, name: u.name, email: u.email, restaurant: rest._id });
}));

r.patch('/:id', allow('admin'), asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'restaurant id');
  const upd = pick(req.body || {}, ADMIN_EDITABLE); // prefix, owner, active are NOT editable here
  const rest = await Restaurant.findByIdAndUpdate(req.params.id, upd, { new: true, runValidators: true });
  if (!rest) throw new HttpError(404, 'Restaurant not found');
  await logActivity(req.user, 'updated', 'Restaurant', rest._id, Object.keys(upd).join(','));
  res.json(rest);
}));

// Safe deactivation instead of destructive delete: history and complaints are preserved.
r.post('/:id/deactivate', allow('admin'), asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'restaurant id');
  const rest = await Restaurant.findByIdAndUpdate(req.params.id, { active: false, deactivatedAt: new Date() }, { new: true });
  if (!rest) throw new HttpError(404, 'Restaurant not found');
  const openComplaints = await Complaint.countDocuments({ restaurant: rest._id, status: { $nin: ['Resolved', 'Rejected'] } });
  await logActivity(req.user, 'deactivated', 'Restaurant', rest._id, `${rest.prefix}; open complaints: ${openComplaints}`);
  res.json({ restaurant: rest, openComplaints });
}));
r.post('/:id/activate', allow('admin'), asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'restaurant id');
  const rest = await Restaurant.findByIdAndUpdate(req.params.id, { active: true, $unset: { deactivatedAt: 1 } }, { new: true });
  if (!rest) throw new HttpError(404, 'Restaurant not found');
  await logActivity(req.user, 'activated', 'Restaurant', rest._id, rest.prefix);
  res.json({ restaurant: rest });
}));

export default r;
