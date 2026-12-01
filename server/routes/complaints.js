import { Router } from 'express';
import crypto from 'node:crypto';
import { Complaint, Restaurant, Inspection, Assignment, User, Upload, STATUSES, CATEGORIES, INSPECTION_RESULTS, ACTIVE_STATUSES, CLOSED_STATUSES } from '../models/index.js';
import { protect, allow } from '../middleware/auth.js';
import { asyncHandler, bad, HttpError } from '../utils/http.js';
import * as v from '../utils/validate.js';
import { validateComplaintId, classify, priorityDecision, slaHoursFor, escapeRegex } from '../utils/rules.js';
import { assignComplaint, withRoutingLock, isEligible } from '../services/routing.js';
import { notify, notifyRestaurant, logActivity } from '../services/notify.js';
import { buildInspectionPdf } from '../utils/pdf.js';

const r = Router();
r.use(protect);

const same = (a, b) => !!a && !!b && String(a._id || a) === String(b._id || b);
function canAccess(u, c) {
  if (u.role === 'admin') return true;
  if (u.role === 'consumer') return same(c.consumer, u._id);
  if (u.role === 'restaurant') return same(c.restaurant, u.restaurant);
  if (u.role === 'officer') return same(c.assignedOfficer, u._id);
  return false;
}
async function load(req, populate = '') {
  v.reqId(req.params.id, 'complaint id');
  const q = Complaint.findById(req.params.id);
  if (populate) q.populate(populate);
  const c = await q;
  if (!c) throw new HttpError(404, 'Complaint not found');
  if (!canAccess(req.user, c)) throw new HttpError(403, 'You do not have access to this complaint');
  return c;
}
async function imageList(arr, label, req, purpose, complaint) {
  if (arr === undefined) return [];
  if (!Array.isArray(arr) || arr.length > 5 || new Set(arr).size !== arr.length || arr.some(u => typeof u !== 'string')) throw bad(`${label} must contain at most 5 distinct uploaded image URLs`);
  const files = await Upload.find({ url: { $in: arr }, owner: req.user._id, purpose });
  if (files.length !== arr.length || files.some(f => f.complaint && String(f.complaint) !== String(complaint))) throw bad(`${label} must belong to you, match this purpose and have been uploaded through SafeBite`);
  return arr;
}
async function attachFiles(urls, complaint) {
  if (!urls.length) return [];
  const filter = { url: { $in: urls } };
  const claims = await Upload.updateMany({ ...filter, $or: [{ complaint: null }, { complaint }] }, { complaint });
  if (claims.matchedCount !== urls.length) throw new HttpError(409, 'One or more images are attached to another complaint');
  return Upload.find({ ...filter, complaint }).distinct('_id');
}
const todayCode = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');
const genId = (prefix) => `COMP-${todayCode()}-${prefix}${String(crypto.randomInt(0, 10000)).padStart(4, '0')}`;

// ---------- create ----------
r.post('/', allow('consumer'), asyncHandler(async (req, res) => {
  const b = req.body || {};
  v.reqId(b.restaurant, 'restaurant');
  const rest = await Restaurant.findById(b.restaurant);
  if (!rest || !rest.active) throw bad('Selected restaurant is invalid or inactive');
  const urgency = v.oneOf(b.urgency, ['Normal', 'Emergency'], 'Urgency') || 'Normal';
  const description = v.text(b.description, { label: 'Description', min: 10, max: 2000, required: true });
  const images = await imageList(b.images, 'Images', req, 'complaint');
  const incidentAt = v.dateInput(b.incidentAt, 'Incident date/time');
  if (!incidentAt) throw bad('Incident date and time is required');
  if (+incidentAt > Date.now()) throw bad('Incident date/time cannot be in the future');
  const suggestedCategory = v.oneOf(b.suggestedCategory, CATEGORIES, 'Suggested category');

  let complaintId = b.complaintId;
  if (complaintId === undefined || complaintId === '') complaintId = null;
  else if (typeof complaintId !== 'string') throw bad('Complaint ID must be text');
  if (complaintId) {
    const val = validateComplaintId(complaintId);
    if (!val.valid) throw bad(val.reason, { validation: val });
    if (val.resto_code !== rest.prefix) throw bad('Complaint ID prefix must match the selected restaurant prefix', { validation: val });
    if (+new Date(`${val.date}T00:00:00Z`) > Date.now() + 36 * 3600000) throw bad('Complaint ID date cannot be in the future');
    if (await Complaint.exists({ complaintId })) throw new HttpError(409, 'Complaint ID already exists');
  } else {
    for (let n = 0; n < 8 && !complaintId; n++) { const g = genId(rest.prefix); if (!(await Complaint.exists({ complaintId: g }))) complaintId = g; }
    if (!complaintId) throw new HttpError(503, 'Could not generate a unique complaint ID; try again');
  }
  const dup = await Complaint.exists({ consumer: req.user._id, restaurant: rest._id, description, createdAt: { $gt: new Date(Date.now() - 24 * 3600000) } });
  if (dup) throw new HttpError(409, 'You already submitted an identical complaint for this restaurant in the last 24 hours');

  const cl = classify(description);
  const { priority, reason: priorityReason } = priorityDecision(cl.category, urgency, description);
  const c = new Complaint({
    incidentAt, suggestedCategory, priorityReason, priorityBase: priority, priorityHistory: [{ to: priority, reason: priorityReason }],
    complaintId, consumer: req.user._id, restaurant: rest._id, restaurantCode: rest.prefix, description, urgency,
    category: cl.category, matched: cl.matched, manualReview: cl.manualReview, priority,
    slaDeadline: new Date(Date.now() + slaHoursFor(priority, urgency) * 3600000), images,
    history: [{ status: 'Pending', note: 'Complaint submitted and validated', by: req.user._id }],
  });
  try {
    c.attachments = await attachFiles(images, c._id);
    await c.save();
  } catch (error) {
    await Upload.updateMany({ complaint: c._id }, { $unset: { complaint: 1 } });
    throw error;
  }
  const assignment = await assignComplaint(c);
  await logActivity(req.user, 'submitted', 'Complaint', c._id, complaintId);
  await notify(req.user._id, 'Complaint received', `${complaintId} was submitted successfully`, `/complaints/${c._id}`);
  await notifyRestaurant(rest._id, 'New complaint received', `${complaintId} was filed against ${rest.name}`, `/complaints/${c._id}`);
  res.status(201).json({ complaint: assignment.complaint, classification: cl, assignment: { decision: assignment.decision, note: assignment.note, officer: assignment.officer ? { name: assignment.officer.name, officerCode: assignment.officer.officerCode } : null } });
}));

// ---------- list / search / filter / paginate ----------
r.get('/', asyncHandler(async (req, res) => {
  const q = req.query, u = req.user, filter = {};
  const pg = v.paging(q, { limit: 20, max: 100 });
  if (u.role === 'consumer') filter.consumer = u._id;
  if (u.role === 'restaurant') filter.restaurant = u.restaurant;
  if (u.role === 'officer') filter.assignedOfficer = u._id;
  const status = v.oneOf(q.status, STATUSES, 'status'); if (status) filter.status = status;
  const category = v.oneOf(q.category, CATEGORIES, 'category'); if (category) filter.category = category;
  if (q.priority !== undefined && q.priority !== '') filter.priority = v.int(q.priority, { label: 'priority', min: 1, max: 4 });
  const urgency = v.oneOf(q.urgency, ['Normal', 'Emergency'], 'urgency'); if (urgency) filter.urgency = urgency;
  if (q.restaurant !== undefined && q.restaurant !== '') {
    v.reqId(q.restaurant, 'restaurant');
    if (u.role === 'restaurant' && !same(q.restaurant, u.restaurant)) filter.restaurant = null; else filter.restaurant = q.restaurant;
  }
  if (q.officer !== undefined && q.officer !== '') { if (u.role !== 'admin') throw new HttpError(403, 'Only administrators can filter by officer'); v.reqId(q.officer, 'officer'); filter.assignedOfficer = q.officer; }
  if (q.unassigned === 'true') { if (u.role !== 'admin') throw new HttpError(403, 'Only administrators can filter unassigned complaints'); filter.assignedOfficer = null; }
  const from = v.dateInput(q.from, 'from'), to = v.dateInput(q.to, 'to');
  if (from || to) { filter.createdAt = {}; if (from) filter.createdAt.$gte = from; if (to) filter.createdAt.$lt = new Date(+to + 86400000); }
  if (q.search !== undefined) {
    const s = v.text(q.search, { label: 'search', max: 100 });
    if (s) { const re = new RegExp(escapeRegex(s), 'i'); filter.$or = [{ complaintId: re }, { description: re }]; } // user text is always escaped
  }
  const sort = v.sortSpec(q, ['createdAt', 'priority', 'status', 'complaintId', 'category']);
  const populateConsumer = u.role === 'restaurant' ? null : { path: 'consumer', select: 'name email' };
  let find = Complaint.find(filter).select('-matched -history').populate('restaurant', 'name prefix').populate('assignedOfficer', 'name officerCode').sort(sort).skip(pg.skip).limit(pg.limit).lean();
  if (populateConsumer) find = find.populate(populateConsumer); else find = find.select('-consumer');
  const [items, total] = await Promise.all([find, Complaint.countDocuments(filter)]);
  res.json(v.pageResult(items, total, pg));
}));

// ---------- detail ----------
r.get('/:id', asyncHandler(async (req, res) => {
  const c = await load(req);
  const [full, inspections, assignments] = await Promise.all([
    Complaint.findById(c._id).populate('consumer', 'name email phone').populate('restaurant').populate('assignedOfficer', 'name email officerCode zone').populate('history.by', 'name role').lean(),
    Inspection.find({ complaint: c._id }).populate('officer', 'name officerCode').sort({ createdAt: -1 }).lean(),
    req.user.role === 'admin' || req.user.role === 'officer' ? Assignment.find({ complaint: c._id }).populate('officer', 'name officerCode').sort({ createdAt: 1 }).lean() : [],
  ]);
  if (req.user.role === 'restaurant') {
    delete full.consumer;
    for (const event of full.history) if (event.by?.role === 'consumer') delete event.by;
  } // consumer identity is not shared with the restaurant
  if (req.user.role === 'consumer') delete full.matched;
  res.json({ complaint: full, inspections, assignments });
}));

// ---------- status ----------
const TRANSITIONS = {
  Pending: ['Rejected'],
  Assigned: ['In Progress', 'Information Requested', 'Resolved', 'Rejected', 'Escalated'],
  'In Progress': ['Information Requested', 'Awaiting Restaurant Response', 'Resolved', 'Rejected', 'Escalated'],
  'Information Requested': ['In Progress', 'Awaiting Restaurant Response', 'Resolved', 'Rejected', 'Escalated'],
  'Awaiting Restaurant Response': ['In Progress', 'Escalated'],
  'Under Review': ['Awaiting Restaurant Response', 'Resolved', 'Escalated', 'Rejected'],
  Escalated: ['In Progress', 'Rejected'],
};
r.patch('/:id/status', allow('officer', 'admin'), asyncHandler(async (req, res) => {
  const c = await load(req);
  const status = v.oneOf(req.body?.status, STATUSES, 'status', { required: true });
  const note = v.text(req.body?.note, { label: 'Note', max: 1000 });
  if (CLOSED_STATUSES.includes(c.status)) throw bad('A closed complaint cannot be changed');
  if (!(TRANSITIONS[c.status] || []).includes(status)) throw bad(`Cannot move a complaint from "${c.status}" to "${status}"`);
  if ((CLOSED_STATUSES.includes(status) || ['Escalated', 'Awaiting Restaurant Response'].includes(status)) && (!note || note.length < 5)) throw bad('A reason (5+ characters) is required to close, escalate or request corrective action');
  if (c.status === 'Escalated' && req.user.role !== 'admin') throw new HttpError(403, 'Only administrators can reopen or reject an escalated complaint');
  if (status === 'Resolved' && !await Inspection.exists({ complaint: c._id })) throw bad('Record an inspection before resolving the complaint');
  c.status = status;
  if (note) c.resolutionNote = CLOSED_STATUSES.includes(status) ? note : c.resolutionNote;
  if (CLOSED_STATUSES.includes(status)) c.closedAt = new Date();
  c.history.push({ status, note: note || status, by: req.user._id });
  await c.save();
  await notify(c.consumer, 'Complaint updated', `${c.complaintId} is now "${status}"`, `/complaints/${c._id}`);
  await notifyRestaurant(c.restaurant, 'Complaint updated', `${c.complaintId} is now "${status}"`, `/complaints/${c._id}`);
  if (status === 'Escalated') {
    const admins = await User.find({ role: 'admin', active: true });
    await Promise.all(admins.map(u => notify(u._id, 'Complaint escalated', `${c.complaintId}: ${note}`, `/complaints/${c._id}`)));
  }
  await logActivity(req.user, 'status_updated', 'Complaint', c._id, `${c.complaintId} -> ${status}`);
  res.json(c);
}));

r.post('/:id/notes', allow('officer', 'admin'), asyncHandler(async (req, res) => {
  const c = await load(req);
  if (!ACTIVE_STATUSES.includes(c.status) || c.status === 'Escalated') throw bad('Investigation notes require an active investigation');
  const note = v.text(req.body?.note, { label: 'Investigation note', min: 5, max: 1000, required: true });
  c.history.push({ status: c.status, note, by: req.user._id });
  await c.save();
  await logActivity(req.user, 'investigation_note', 'Complaint', c._id, c.complaintId);
  res.status(201).json({ message: 'Investigation note added' });
}));

r.patch('/:id/priority', allow('officer', 'admin'), asyncHandler(async (req, res) => {
  const c = await load(req);
  if (CLOSED_STATUSES.includes(c.status)) throw bad('Closed complaints cannot change priority');
  const priority = v.int(req.body?.priority, { label: 'Priority', min: 1, max: 4 });
  if (priority === undefined) throw bad('Priority is required');
  const reason = v.text(req.body?.reason, { label: 'Reason', min: 5, max: 1000, required: true });
  if (priority === c.priority) throw bad('Priority is already set to this value');
  c.priorityHistory.push({ from: c.priority, to: priority, reason, by: req.user._id });
  c.priority = priority; c.priorityBase = priority; c.prioritySince = new Date(); c.priorityReason = reason;
  c.slaDeadline = new Date(+c.createdAt + slaHoursFor(priority, c.urgency) * 3600000);
  c.history.push({ status: c.status, note: `Priority overridden to P${priority}: ${reason}`, by: req.user._id });
  await c.save();
  await logActivity(req.user, 'priority_overridden', 'Complaint', c._id, reason);
  await notify(c.consumer, 'Priority updated', `${c.complaintId}: P${priority}. ${reason}`, `/complaints/${c._id}`);
  res.json(c);
}));

// ---------- admin manual assignment (keeps assignment history) ----------
r.post('/:id/assign', allow('admin'), asyncHandler(async (req, res) => withRoutingLock(async () => {
  const c = await load(req);
  v.reqId(req.body?.officerId, 'officer');
  if (CLOSED_STATUSES.includes(c.status)) throw bad('Closed complaints cannot be reassigned');
  const o = await User.findOne({ _id: req.body.officerId, role: 'officer', active: true });
  if (!o) throw bad('Officer not found or inactive');
  if (same(c.assignedOfficer, o._id)) throw bad('Complaint is already assigned to this officer');
  if (!await isEligible(o)) throw bad('Officer is unavailable or at workload capacity');
  const previous = c.assignedOfficer;
  const note = v.text(req.body?.note, { label: 'Assignment reason', min: 5, max: 500, required: true });
  await Assignment.updateMany({ complaint: c._id, active: true }, { active: false, endedAt: new Date() });
  await Assignment.create({ complaint: c._id, officer: o._id, assignedBy: req.user._id, decision: 'MANUAL', note, active: true });
  c.assignedOfficer = o._id; c.assignmentDecision = 'MANUAL'; c.assignmentNote = note; c.zone = o.zone;
  if (c.status === 'Pending') c.status = 'Assigned';
  c.history.push({ status: c.status, note: `${note} (${o.officerCode || o.name})`, by: req.user._id });
  await c.save();
  await notify(o._id, 'New complaint assigned', `${c.complaintId} was assigned to you`, `/complaints/${c._id}`);
  if (previous) await notify(previous, 'Complaint reassigned', `${c.complaintId} was reassigned to another officer`);
  await notify(c.consumer, 'Complaint assigned', `${c.complaintId} has been assigned to a food safety officer`, `/complaints/${c._id}`);
  await logActivity(req.user, 'assigned', 'Complaint', c._id, `${c.complaintId} -> ${o.officerCode || o.name}; reason: ${note}`);
  res.json(c);
})));

// ---------- restaurant response ----------
r.patch('/:id/response', allow('restaurant'), asyncHandler(async (req, res) => {
  const c = await load(req);
  if (CLOSED_STATUSES.includes(c.status) || c.status === 'Escalated') throw bad('Responses are not accepted for closed or escalated complaints');
  const response = v.text(req.body?.response, { label: 'Response', min: 5, max: 2000, required: true });
  const correctiveAction = v.text(req.body?.correctiveAction, { label: 'Corrective action', max: 2000 });
  const evidence = await imageList(req.body?.evidence, 'Evidence', req, 'corrective', c._id);
  c.restaurantResponse = response; c.correctiveAction = correctiveAction; c.correctiveEvidence = evidence; c.respondedAt = new Date();
  c.responseHistory.push({ response, correctiveAction, evidence, by: req.user._id });
  c.attachments.addToSet(...await attachFiles(evidence, c._id));
  if (c.status === 'Awaiting Restaurant Response') c.status = 'Under Review';
  c.history.push({ status: c.status, note: `Restaurant responded${correctiveAction ? ' with corrective action' : ''}`, by: req.user._id });
  await c.save();
  await notify(c.consumer, 'Restaurant response received', `${c.complaintId} has a response from the restaurant`, `/complaints/${c._id}`);
  await notify(c.assignedOfficer, 'Restaurant responded', `${c.complaintId}: the restaurant submitted a response`, `/complaints/${c._id}`);
  await logActivity(req.user, 'restaurant_response', 'Complaint', c._id, c.complaintId);
  res.json(c);
}));

// ---------- consumer feedback ----------
r.post('/:id/feedback', allow('consumer'), asyncHandler(async (req, res) => {
  const c = await load(req);
  if (c.status !== 'Resolved') throw bad('Feedback is available only after your complaint is resolved');
  if (c.feedback?.rating) throw new HttpError(409, 'Feedback has already been submitted');
  const rating = v.int(req.body?.rating, { label: 'Rating', min: 1, max: 5 });
  if (rating === undefined) throw bad('Rating (1-5) is required');
  c.feedback = { rating, comment: v.text(req.body?.comment, { label: 'Comment', max: 1000 }), at: new Date() };
  c.history.push({ status: c.status, note: `Consumer feedback: ${rating}/5`, by: req.user._id });
  await c.save();
  await notify(c.assignedOfficer, 'Consumer feedback', `${c.complaintId} received ${rating}/5 feedback`, `/complaints/${c._id}`);
  res.status(201).json(c.feedback);
}));

// ---------- inspections ----------
r.post('/:id/inspections', allow('officer', 'admin'), asyncHandler(async (req, res) => {
  const c = await load(req);
  const b = req.body || {};
  if (!ACTIVE_STATUSES.includes(c.status) || c.status === 'Escalated') throw bad('Inspections can only be recorded for assigned, in-progress or information-requested complaints');
  const findings = v.text(b.findings, { label: 'Findings', min: 10, max: 4000, required: true });
  const result = v.oneOf(b.result, INSPECTION_RESULTS, 'Result') || 'Follow-up Required';
  const recommendations = v.text(b.recommendations, { label: 'Recommendations', max: 2000 });
  const evidence = await imageList(b.evidence, 'Evidence', req, 'inspection', c._id);
  const date = v.dateInput(b.inspectionDate, 'Inspection date');
  if (date && +date > Date.now() + 36 * 3600000) throw bad('Inspection date cannot be in the future');
  const i = await Inspection.create({ complaint: c._id, officer: req.user._id, findings, result, recommendations, evidence, attachments: await attachFiles(evidence, c._id), inspectionDate: date || new Date() });
  if (c.status === 'Assigned') { c.status = 'In Progress'; c.history.push({ status: 'In Progress', note: 'Inspection started', by: req.user._id }); }
  c.history.push({ status: c.status, note: `Inspection report added (${result})`, by: req.user._id });
  await c.save();
  await notify(c.consumer, 'Inspection recorded', `An inspection was recorded for ${c.complaintId}`, `/complaints/${c._id}`);
  await notifyRestaurant(c.restaurant, 'Inspection recorded', `An inspection report was added for ${c.complaintId} (${result})`, `/complaints/${c._id}`);
  await logActivity(req.user, 'inspection_created', 'Inspection', i._id, c.complaintId);
  res.status(201).json(i);
}));

// ---------- PDF report ----------
r.get('/:id/report', asyncHandler(async (req, res) => {
  const c = await load(req, 'restaurant');
  let insp;
  if (req.query.inspectionId) { v.reqId(req.query.inspectionId, 'inspection id'); insp = await Inspection.findOne({ _id: req.query.inspectionId, complaint: c._id }).populate('officer'); }
  else insp = await Inspection.findOne({ complaint: c._id }).sort({ createdAt: -1 }).populate('officer');
  if (!insp) throw new HttpError(404, 'No inspection report exists for this complaint yet');
  const pdf = await buildInspectionPdf({ complaint: c, restaurant: c.restaurant, officer: insp.officer, inspection: insp });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="inspection-${c.complaintId}.pdf"`, 'Content-Length': pdf.length, 'Cache-Control': 'no-store' });
  res.send(pdf);
}));

export default r;
