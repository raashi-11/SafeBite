import { Router } from 'express';
import multer from 'multer';
import { Complaint, Notification, ActivityLog, Upload, User, STATUSES, ACTIVE_STATUSES } from '../models/index.js';
import { protect, allow } from '../middleware/auth.js';
import { asyncHandler, bad, HttpError } from '../utils/http.js';
import * as v from '../utils/validate.js';
import { validateComplaintId, classify, priorityDecision } from '../utils/rules.js';
import { uploadsConfigured, uploadImage, sniffImage, ALLOWED_TYPES, MAX_BYTES } from '../services/uploads.js';
import mongoose from 'mongoose';
import path from 'node:path';
import { cloudBytes, localUploadDir } from '../services/uploads.js';

export const notifications = Router();
notifications.use(protect);
notifications.get('/', asyncHandler(async (req, res) => {
  const pg = v.paging(req.query, { limit: 30, max: 100 });
  const filter = { user: req.user._id };
  if (req.query.unread === 'true') filter.read = false;
  const [items, total, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user: req.user._id, read: false }),
  ]);
  res.json({ ...v.pageResult(items, total, pg), unread });
}));
notifications.patch('/read-all', asyncHandler(async (req, res) => {
  const r = await Notification.updateMany({ user: req.user._id, read: false }, { read: true });
  res.json({ updated: r.modifiedCount });
}));
notifications.patch('/:id/read', asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'notification id');
  const n = await Notification.findOneAndUpdate({ _id: req.params.id, user: req.user._id }, { read: true }, { new: true });
  if (!n) throw new HttpError(404, 'Notification not found');
  res.json(n);
}));

// ---------- uploads ----------
export const uploads = Router();
uploads.use(protect);
const mem = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 5 },
  fileFilter: (_req, f, cb) => (ALLOWED_TYPES.includes(f.mimetype) ? cb(null, true) : cb(new HttpError(400, 'Only JPEG, PNG or WebP images are allowed'))) });
const PURPOSE_ROLES = { complaint: ['consumer'], inspection: ['officer', 'admin'], corrective: ['restaurant'] };
uploads.get('/status', (req, res) => res.json({ enabled: uploadsConfigured(), maxMB: MAX_BYTES / 1048576, types: ALLOWED_TYPES }));
uploads.post('/', (req, res, next) => {
  const purpose = req.query.purpose;
  if (!Object.hasOwn(PURPOSE_ROLES, purpose)) return next(bad('purpose must be one of: complaint, inspection, corrective'));
  if (!PURPOSE_ROLES[purpose].includes(req.user.role)) return next(new HttpError(403, 'You cannot upload images for this purpose'));
  if (!uploadsConfigured()) return next(new HttpError(503, 'Image uploads are not configured on this server (Cloudinary credentials missing). You can submit without images.', { code: 'UPLOADS_NOT_CONFIGURED' }));
  next();
}, mem.array('files', 5), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw bad('Attach at least one image in the "files" field');
  for (const f of req.files) if (sniffImage(f.buffer) !== f.mimetype) throw bad(`"${f.originalname}" is not a valid ${f.mimetype} image`);
  const out = [];
  for (const f of req.files) {
    const stored = await uploadImage(f, `safebite/${req.query.purpose}`);
    const id = new mongoose.Types.ObjectId();
    const record = await Upload.create({ _id: id, owner: req.user._id, purpose: req.query.purpose, ...stored,
      url: `/api/uploads/files/${id}`, mime: f.mimetype, size: f.size });
    out.push({ id: record._id, url: record.url, mime: record.mime, size: record.size, publicId: record.publicId });
  }
  res.status(201).json({ files: out });
}));

uploads.get('/files/:id', asyncHandler(async (req, res) => {
  v.reqId(req.params.id, 'upload id');
  const file = await Upload.findById(req.params.id);
  if (!file) throw new HttpError(404, 'Image not found');
  let authorised = req.user.role === 'admin' || String(file.owner) === String(req.user._id);
  if (!authorised && file.complaint) {
    const match = req.user.role === 'consumer' ? { consumer: req.user._id } : req.user.role === 'restaurant' ? { restaurant: req.user.restaurant } : { assignedOfficer: req.user._id };
    authorised = !!await Complaint.exists({ _id: file.complaint, ...match });
  }
  if (!authorised) throw new HttpError(403, 'You do not have access to this image');
  res.set({ 'Content-Type': file.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  if (!file.filename) return res.send(await cloudBytes(file));
  res.sendFile(path.join(localUploadDir(), path.basename(file.filename)));
}));

// ---------- rule helper endpoints ----------
export const rules = Router();
rules.use(protect);
rules.post('/validate', (req, res) => res.json(validateComplaintId(typeof req.body?.complaint_id === 'string' ? req.body.complaint_id : '')));
rules.post('/classify', (req, res) => {
  const d = typeof req.body?.description === 'string' ? req.body.description.slice(0, 2000) : '';
  const c = classify(d);
  res.json({ ...c, ...priorityDecision(c.category, req.body?.urgency === 'Emergency' ? 'Emergency' : 'Normal', d) });
});

// ---------- stats (scoped per role) ----------
export const stats = Router();
stats.use(protect);
stats.get('/', asyncHandler(async (req, res) => {
  const u = req.user;
  const match = u.role === 'admin' ? {} : u.role === 'consumer' ? { consumer: u._id } : u.role === 'restaurant' ? { restaurant: u.restaurant } : { assignedOfficer: u._id };
  const group = (f) => Complaint.aggregate([{ $match: match }, { $group: { _id: f, count: { $sum: 1 } } }]);
  const since = new Date(); since.setUTCDate(1); since.setUTCMonth(since.getUTCMonth() - 5); since.setUTCHours(0, 0, 0, 0);
  const [total, statuses, categories, priorities, zones, overdue, recent, monthly, avg, unassigned] = await Promise.all([
    Complaint.countDocuments(match), group('$status'), group('$category'), group('$priority'), group('$zone'),
    Complaint.countDocuments({ ...match, status: { $nin: ['Resolved', 'Rejected'] }, slaDeadline: { $lt: new Date() } }),
    Complaint.find(match).sort({ createdAt: -1 }).limit(6).select('complaintId status priority category createdAt').populate('restaurant', 'name').lean(),
    Complaint.aggregate([{ $match: { ...match, createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, count: { $sum: 1 } } }]),
    Complaint.aggregate([{ $match: { ...match, status: 'Resolved', closedAt: { $ne: null } } }, { $group: { _id: null, ms: { $avg: { $subtract: ['$closedAt', '$createdAt'] } } } }]),
    u.role === 'admin' ? Complaint.countDocuments({ status: 'Pending', assignedOfficer: null }) : 0,
  ]);
  const months = []; const d = new Date(since);
  for (let i = 0; i < 6; i++) { months.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() + 1); }
  const mm = Object.fromEntries(monthly.map((x) => [x._id, x.count]));
  const out = {
    total, overdue, unassigned,
    statuses: Object.fromEntries(STATUSES.map((s) => [s, statuses.find((x) => x._id === s)?.count || 0])),
    categories: Object.fromEntries(categories.map((x) => [x._id, x.count])),
    priorities: Object.fromEntries([1, 2, 3, 4].map((p) => [`P${p}`, priorities.find((x) => x._id === p)?.count || 0])),
    zones: Object.fromEntries(zones.map((x) => [x._id || 'Unassigned', x.count])),
    monthly: months.map((m) => ({ month: m, count: mm[m] || 0 })),
    avgResolutionHours: avg[0] ? Math.round((avg[0].ms / 3600000) * 10) / 10 : null,
    recent,
  };
  if (u.role === 'officer') out.workload = { active: await Complaint.countDocuments({ assignedOfficer: u._id, status: { $in: ACTIVE_STATUSES } }), capacity: u.capacity, availability: u.availability };
  if (u.role === 'consumer') out.feedbackPending = await Complaint.countDocuments({ consumer: u._id, status: 'Resolved', 'feedback.rating': { $exists: false } });
  res.json(out);
}));

// ---------- health ----------
export const health = Router();
health.get('/', (req, res) => res.json({ ok: true, service: 'SafeBite MERN API', db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' }));
