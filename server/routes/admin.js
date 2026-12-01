import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User, Complaint, RoutingRule, ActivityLog, Region, DEFAULT_REGIONS, ROLES, ACTIVE_STATUSES } from '../models/index.js';
import { protect, allow } from '../middleware/auth.js';
import { asyncHandler, bad, HttpError } from '../utils/http.js';
import * as v from '../utils/validate.js';
import { escapeRegex } from '../utils/rules.js';
import { bcryptRounds } from '../config/env.js';
import { logActivity, notify } from '../services/notify.js';
import { dispatchQueue, queuedComplaints, effectivePriority, officerLoad } from '../services/routing.js';

const r = Router();
r.use(protect, allow('admin'));

r.get('/regions', asyncHandler(async (_req, res) => {
  res.json({ items: await Region.find().sort('name'), suggested: DEFAULT_REGIONS });
}));
r.post('/regions', asyncHandler(async (req, res) => {
  const name = v.text(req.body?.name, { label: 'Region name', min: 2, max: 40, required: true });
  const region = await Region.create({ name });
  await logActivity(req.user, 'region_created', 'Region', region._id, name);
  res.status(201).json(region);
}));
r.patch('/regions/:id', asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'region id');
  const active = v.bool(req.body?.active);
  if (active === undefined) throw bad('active is required');
  const region = await Region.findByIdAndUpdate(req.params.id, { active }, { new: true });
  if (!region) throw new HttpError(404, 'Region not found');
  await logActivity(req.user, 'region_updated', 'Region', region._id, `active=${active}`);
  res.json(region);
}));

// ----- users -----
r.get('/users', asyncHandler(async (req, res) => {
  const q = req.query, filter = {}, pg = v.paging(q, { limit: 20, max: 100 });
  const role = v.oneOf(q.role, ROLES, 'role'); if (role) filter.role = role;
  if (q.active === 'true' || q.active === 'false') filter.active = q.active === 'true';
  const s = v.text(q.search, { label: 'search', max: 100 });
  if (s) { const re = new RegExp(escapeRegex(s), 'i'); filter.$or = [{ name: re }, { email: re }]; }
  const [items, total] = await Promise.all([
    User.find(filter).select('-password').populate('restaurant', 'name prefix').sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).lean(),
    User.countDocuments(filter),
  ]);
  res.json(v.pageResult(items, total, pg));
}));
r.post('/users', asyncHandler(async (req, res) => { // secure provisioning of additional administrator accounts
  const b = req.body || {};
  const u = await User.create({ name: v.text(b.name, { label: 'Name', min: 2, max: 100, required: true }), email: v.email(b.email), password: await bcrypt.hash(v.password(b.password), bcryptRounds()), role: 'admin', zone: 'Central' });
  await logActivity(req.user, 'admin_created', 'User', u._id, u.email);
  res.status(201).json({ id: u._id, name: u.name, email: u.email, role: u.role });
}));
r.patch('/users/:id', asyncHandler(async (req, res) => { // only the active flag can be changed; roles are immutable here
  v.reqId(req.params.id, 'user id');
  const active = v.bool(req.body?.active);
  if (active === undefined) throw bad('active (true/false) is required');
  if (String(req.params.id) === String(req.user._id) && !active) throw bad('You cannot deactivate your own account');
  const u = await User.findByIdAndUpdate(req.params.id, active ? { active } : { $set: { active }, $inc: { tokenVersion: 1 } }, { new: true }).select('-password');
  if (!u) throw new HttpError(404, 'User not found');
  await logActivity(req.user, 'user_updated', 'User', u._id, `active=${u.active}`);
  res.json(u);
}));

r.post('/users/:id/notifications', asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'recipient');
  const title = v.text(req.body?.title, { label: 'Title', max: 100, required: true });
  const message = v.text(req.body?.message, { label: 'Message', max: 1000, required: true });
  const recipient = await User.findOne({ _id: req.params.id, active: true });
  if (!recipient) throw new HttpError(404, 'Active recipient not found');
  const notification = await notify(recipient._id, title, message);
  if (!notification) throw new HttpError(503, 'Notification could not be saved');
  await logActivity(req.user, 'notification_sent', 'Notification', notification._id, recipient.email);
  res.status(201).json(notification);
}));

// ----- officers -----
r.post('/officers', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const zone = v.text(b.zone, { label: 'Zone', max: 40, required: true });
  const officerCode = v.text(b.officerCode, { label: 'Officer code', min: 2, max: 20, required: true }).toUpperCase();
  const u = await User.create({
    name: v.text(b.name, { label: 'Name', min: 2, max: 100, required: true }), email: v.email(b.email),
    password: await bcrypt.hash(v.password(b.password), bcryptRounds()), phone: v.phone(b.phone), role: 'officer', zone, officerCode,
    capacity: v.int(b.capacity, { label: 'Capacity', min: 1, max: 50, def: 3 }),
  });
  await logActivity(req.user, 'officer_created', 'User', u._id, officerCode);
  res.status(201).json({ id: u._id, name: u.name, email: u.email, zone: u.zone, officerCode: u.officerCode, capacity: u.capacity });
}));
r.get('/officers', asyncHandler(async (req, res) => {
  const users = await User.find({ role: 'officer' }).select('-password').sort('zone officerCode').lean();
  res.json(await Promise.all(users.map(async (u) => ({ ...u, load: await officerLoad(u._id) }))));
}));
r.patch('/officers/:id', asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'officer id');
  const u = await User.findOne({ _id: req.params.id, role: 'officer' });
  if (!u) throw new HttpError(404, 'Officer not found');
  const b = req.body || {};
  if (b.availability !== undefined) u.availability = v.bool(b.availability);
  if (b.capacity !== undefined) u.capacity = v.int(b.capacity, { label: 'Capacity', min: 1, max: 50 });
  if (b.zone !== undefined) u.zone = v.text(b.zone, { label: 'Zone', max: 40, required: true });
  if (b.name !== undefined) u.name = v.text(b.name, { label: 'Name', min: 2, max: 100, required: true });
  if (b.phone !== undefined) u.phone = v.phone(b.phone);
  await u.save();
  await logActivity(req.user, 'officer_updated', 'User', u._id, u.officerCode);
  res.json(u);
}));

// ----- routing rules -----
const prefixOf = (p) => { if (typeof p !== 'string' || !/^[A-Z]{3}$/.test(p)) throw bad('Prefix must be exactly three uppercase letters (A-Z)'); return p; };
r.get('/routing', asyncHandler(async (req, res) => {
  const [routes, officers] = await Promise.all([
    RoutingRule.find().populate('primaryOfficer backupOfficer', 'name officerCode zone availability capacity active').sort('zone prefix').lean(),
    User.find({ role: 'officer' }).select('name officerCode zone availability capacity active').sort('zone officerCode').lean(),
  ]);
  res.json({ routes, officers });
}));
r.put('/routing/:prefix', asyncHandler(async (req, res) => {
  const prefix = prefixOf(req.params.prefix);
  const zone = v.text(req.body?.zone, { label: 'Zone', max: 40, required: true });
  v.reqId(req.body?.primaryOfficer, 'primary officer'); v.reqId(req.body?.backupOfficer, 'backup officer');
  const [p, b] = await Promise.all([User.findOne({ _id: req.body.primaryOfficer, role: 'officer', active: true }), User.findOne({ _id: req.body.backupOfficer, role: 'officer', active: true })]);
  if (!p || !b) throw bad('Primary and backup must be active officers');
  if (String(p._id) === String(b._id)) throw bad('Primary and backup officers must be different people');
  if (p.zone !== zone || b.zone !== zone) throw bad(`Both officers must belong to ${zone}`);
  const existed = await RoutingRule.exists({ prefix });
  const rule = await RoutingRule.findOneAndUpdate({ prefix }, { prefix, zone, primaryOfficer: p._id, backupOfficer: b._id, active: true }, { upsert: true, new: true, runValidators: true });
  await logActivity(req.user, existed ? 'routing_updated' : 'routing_created', 'RoutingRule', rule._id, `${prefix} -> ${zone}`);
  res.status(existed ? 200 : 201).json(rule);
}));
r.patch('/routing/:prefix/active', asyncHandler(async (req, res) => {
  const prefix = prefixOf(req.params.prefix);
  const active = v.bool(req.body?.active);
  if (active === undefined) throw bad('active (true/false) is required');
  const rule = await RoutingRule.findOneAndUpdate({ prefix }, { active }, { new: true });
  if (!rule) throw new HttpError(404, 'Routing rule not found');
  await logActivity(req.user, active ? 'routing_activated' : 'routing_deactivated', 'RoutingRule', rule._id, prefix);
  res.json(rule);
}));
r.delete('/routing/:prefix', asyncHandler(async (req, res) => {
  const prefix = prefixOf(req.params.prefix);
  const del = await RoutingRule.findOneAndDelete({ prefix });
  if (!del) throw new HttpError(404, 'Routing rule not found');
  await logActivity(req.user, 'routing_removed', 'RoutingRule', del._id, prefix);
  res.json({ message: 'Mapping removed. Future complaints for this prefix use the central fallback; existing assignments are unchanged.' });
}));

// ----- queue -----
r.get('/queue', asyncHandler(async (req, res) => {
  const q = await queuedComplaints();
  res.json({ items: q.map(({ doc, eff }) => ({ ...doc.toObject(), effectivePriority: eff, aged: eff < doc.priority })) });
}));
r.post('/queue/dispatch', asyncHandler(async (req, res) => {
  const result = await dispatchQueue();
  await logActivity(req.user, 'queue_dispatched', 'Queue', '', `checked=${result.checked} assigned=${result.assigned}`);
  res.json(result);
}));

// ----- activity -----
r.get('/activity', asyncHandler(async (req, res) => {
  const pg = v.paging(req.query, { limit: 25, max: 100 }), filter = {};
  const e = v.text(req.query.entity, { max: 40 }); if (e) filter.entity = e;
  const [items, total] = await Promise.all([
    ActivityLog.find(filter).populate('actor', 'name role').sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).lean(),
    ActivityLog.countDocuments(filter),
  ]);
  res.json(v.pageResult(items, total, pg));
}));

export default r;
