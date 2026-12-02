import mongoose from 'mongoose';
const { Schema, model } = mongoose;
const ref = (r) => ({ type: Schema.Types.ObjectId, ref: r });

export const ROLES = ['consumer', 'restaurant', 'officer', 'admin'];
export const STATUSES = ['Pending', 'Assigned', 'In Progress', 'Information Requested', 'Awaiting Restaurant Response', 'Under Review', 'Escalated', 'Resolved', 'Rejected'];
export const ACTIVE_STATUSES = ['Assigned', 'In Progress', 'Information Requested', 'Awaiting Restaurant Response', 'Under Review', 'Escalated'];
export const CLOSED_STATUSES = ['Resolved', 'Rejected'];
export const CATEGORIES = ['Hygiene', 'Adulteration', 'Mislabeling', 'Foreign-Object', 'Service', 'Unclassified'];
export const INSPECTION_RESULTS = ['Compliant', 'Violation Found', 'Follow-up Required'];

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false },
  phone: String,
  role: { type: String, enum: ROLES, default: 'consumer' },
  active: { type: Boolean, default: true },
  restaurant: ref('Restaurant'),
  zone: { type: String, default: 'Central' },
  officerCode: String,
  availability: { type: Boolean, default: true },
  capacity: { type: Number, default: 3, min: 1 },
  passwordChangedAt: Date,
  tokenVersion: { type: Number, default: 0 },
  resetTokenHash: { type: String, select: false },
  resetTokenExpires: { type: Date, select: false },
}, { timestamps: true });
userSchema.index({ officerCode: 1 }, { unique: true, partialFilterExpression: { officerCode: { $type: 'string' } } });

const restaurantSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  prefix: { type: String, required: true, unique: true, uppercase: true, match: /^[A-Z]{3}$/ },
  address: String, city: String, contactEmail: String, phone: String,
  owner: ref('User'),
  zone: { type: String, default: 'Central' },
  verified: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
  deactivatedAt: Date,
}, { timestamps: true });

const complaintSchema = new Schema({
  complaintId: { type: String, required: true, unique: true },
  consumer: ref('User'),
  restaurant: ref('Restaurant'),
  restaurantCode: { type: String, required: true, uppercase: true },
  description: { type: String, required: true },
  incidentAt: Date,
  suggestedCategory: { type: String, enum: CATEGORIES },
  priorityReason: String,
  priorityBase: Number,
  prioritySince: Date,
  priorityHistory: [{ from: Number, to: Number, reason: String, by: ref('User'), at: { type: Date, default: Date.now } }],
  attachments: [ref('Upload')],
  responseHistory: [{ response: String, correctiveAction: String, evidence: [String], by: ref('User'), at: { type: Date, default: Date.now } }],
  category: { type: String, enum: CATEGORIES, default: 'Unclassified' },
  matched: { type: Schema.Types.Mixed, default: {} },
  manualReview: { type: Boolean, default: false },
  urgency: { type: String, enum: ['Normal', 'Emergency'], default: 'Normal' },
  priority: { type: Number, min: 1, max: 4, default: 4 },
  slaDeadline: Date,
  zone: String,
  status: { type: String, enum: STATUSES, default: 'Pending' },
  assignedOfficer: ref('User'),
  assignmentDecision: String,
  assignmentNote: String,
  images: [String],
  restaurantResponse: String,
  correctiveAction: String,
  correctiveEvidence: [String],
  respondedAt: Date,
  resolutionNote: String,
  closedAt: Date,
  feedback: { rating: Number, comment: String, at: Date },
  history: [{ status: String, note: String, by: ref('User'), at: { type: Date, default: Date.now } }],
}, { timestamps: true });
complaintSchema.index({ consumer: 1, createdAt: -1 });
complaintSchema.index({ restaurant: 1, createdAt: -1 });
complaintSchema.index({ assignedOfficer: 1, status: 1 });
complaintSchema.index({ status: 1, assignedOfficer: 1, createdAt: 1 });
complaintSchema.index({ createdAt: -1 });

const assignmentSchema = new Schema({
  complaint: { ...ref('Complaint'), required: true },
  officer: ref('User'),
  assignedBy: ref('User'),
  decision: String, note: String,
  active: { type: Boolean, default: true },
  endedAt: Date,
}, { timestamps: true });
assignmentSchema.index({ complaint: 1, active: 1 });

const routingSchema = new Schema({
  prefix: { type: String, required: true, unique: true, uppercase: true, match: /^[A-Z]{3}$/ },
  zone: { type: String, required: true },
  primaryOfficer: ref('User'), backupOfficer: ref('User'),
  active: { type: Boolean, default: true },
}, { timestamps: true });

const inspectionSchema = new Schema({
  complaint: { ...ref('Complaint'), required: true },
  officer: { ...ref('User'), required: true },
  findings: { type: String, required: true },
  result: { type: String, enum: INSPECTION_RESULTS, default: 'Follow-up Required' },
  recommendations: String,
  evidence: [String],
  attachments: [ref('Upload')],
  inspectionDate: { type: Date, default: Date.now },
}, { timestamps: true });
inspectionSchema.index({ complaint: 1, createdAt: -1 });

const notificationSchema = new Schema({
  user: { ...ref('User'), required: true }, title: String, message: String, link: String,
  read: { type: Boolean, default: false },
}, { timestamps: true });
notificationSchema.index({ user: 1, createdAt: -1 });

const activitySchema = new Schema({
  actor: ref('User'), action: String, entity: String, entityId: String, details: String,
}, { timestamps: true });
activitySchema.index({ createdAt: -1 });

export const User = model('User', userSchema);
export const Restaurant = model('Restaurant', restaurantSchema);
export const Complaint = model('Complaint', complaintSchema);
export const Assignment = model('Assignment', assignmentSchema);
export const RoutingRule = model('RoutingRule', routingSchema);
export const Inspection = model('Inspection', inspectionSchema);
export const Notification = model('Notification', notificationSchema);
export const ActivityLog = model('ActivityLog', activitySchema);

const uploadSchema = new Schema({
  owner: { ...ref('User'), required: true }, purpose: { type: String, enum: ['complaint', 'inspection', 'corrective'], required: true },
  url: { type: String, required: true, unique: true }, publicId: String, format: String, filename: String, mime: String, size: Number,
  complaint: ref('Complaint'),
}, { timestamps: true });
export const Upload = model('Upload', uploadSchema);
export const DEFAULT_REGIONS = ['Bengaluru Urban', 'Mysuru', 'Mangaluru', 'Hubballi-Dharwad', 'Belagavi', 'Shivamogga', 'Tumakuru'];
export const Region = model('Region', new Schema({ name: { type: String, required: true, unique: true, maxlength: 80 }, active: { type: Boolean, default: true } }, { timestamps: true }));
