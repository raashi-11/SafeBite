import { User, Complaint, Assignment, RoutingRule, Region, ACTIVE_STATUSES } from '../models/index.js';
import { effectivePriority } from '../utils/rules.js';
import { notify } from './notify.js';

export { effectivePriority };
export const officerLoad = (id) => Complaint.countDocuments({ assignedOfficer: id, status: { $in: ACTIVE_STATUSES } });

export async function isEligible(u) {
  if (!u || u.role !== 'officer' || !u.active || !u.availability) return false;
  return (await officerLoad(u._id)) < u.capacity;
}

async function pickCentral() {
  const list = await User.find({ role: 'officer', zone: 'Central', active: true, availability: true }).sort('officerCode');
  let best = null, bestLoad = Infinity;
  for (const u of list) {
    const load = await officerLoad(u._id);
    if (load < u.capacity && load < bestLoad) { best = u; bestLoad = load; }
  }
  return best;
}

/** Decide an officer for one complaint: manual-review -> central desk; otherwise primary -> backup -> central fallback -> queue. */
async function assignUnlocked(c, { isRetry = false } = {}) {
  let route = await RoutingRule.findOne({ prefix: c.restaurantCode.slice(0, 3), active: { $ne: false } }).populate('primaryOfficer backupOfficer');
  if (route && await Region.exists({ name: route.zone, active: false })) route = null;
  let officer = null, decision = 'QUEUED', note = 'No eligible officer available; complaint is waiting in the dispatch queue';
  if (c.manualReview) {
    officer = await pickCentral();
    if (officer) { decision = 'MANUAL_REVIEW'; note = 'Unclassified complaint routed to central desk for manual review'; }
  } else {
    if (route && route.primaryOfficer?.zone === route.zone && await isEligible(route.primaryOfficer)) { officer = route.primaryOfficer; decision = 'PRIMARY'; note = 'Assigned to primary zone officer'; }
    else if (route && route.backupOfficer?.zone === route.zone && await isEligible(route.backupOfficer)) { officer = route.backupOfficer; decision = 'BACKUP'; note = 'Primary officer unavailable or at capacity; assigned to backup officer'; }
    else {
      const central = await pickCentral();
      if (central) {
        officer = central;
        decision = route ? 'FALLBACK' : 'CENTRAL_FALLBACK';
        note = route ? 'Zone officers unavailable; central fallback used' : `No routing rule for prefix ${c.restaurantCode}; central fallback used`;
      }
    }
  }
  c.zone = route?.zone || 'Central';
  const changed = c.assignmentDecision !== decision;
  c.assignmentDecision = decision; c.assignmentNote = note;
  if (officer) {
    c.assignedOfficer = officer._id; c.status = 'Assigned';
    c.history.push({ status: 'Assigned', note });
    await Assignment.updateMany({ complaint: c._id, active: true }, { active: false, endedAt: new Date() });
    await Assignment.create({ complaint: c._id, officer: officer._id, decision, note, active: true });
    await c.save();
    await notify(officer._id, 'New complaint assigned', `${c.complaintId} (P${c.priority}) was assigned to you`, `/complaints/${c._id}`);
    await notify(c.consumer, 'Complaint assigned', `${c.complaintId} has been assigned to a food safety officer`, `/complaints/${c._id}`);
  } else {
    if (!isRetry || changed) c.history.push({ status: 'Pending', note });
    await c.save();
  }
  return { officer, decision, note };
}

export async function queuedComplaints() {
  const docs = await Complaint.find({ status: 'Pending', assignedOfficer: null });
  const now = new Date();
  return docs
    .map((c) => ({ doc: c, eff: effectivePriority(c, now) }))
    .sort((a, b) => a.eff - b.eff || new Date(a.doc.createdAt) - new Date(b.doc.createdAt));
}

/** Only touches complaints that are still Pending/unassigned. Existing assignments are never changed. */
async function dispatchUnlocked(stopAt) {
  const queue = await queuedComplaints();
  const results = [];
  for (const { doc: c, eff } of queue) {
    if (c.priorityBase == null) c.priorityBase = c.priority;
    if (eff < c.priority) { c.priorityHistory.push({ from: c.priority, to: eff, reason: '24-hour queue aging' }); c.history.push({ status: 'Pending', note: `Priority promoted P${c.priority} -> P${eff} after waiting 24h+ (aging)` }); c.priority = eff; }
    const r = await assignUnlocked(c, { isRetry: true });
    if (stopAt && c._id.equals(stopAt)) return r;
    results.push({ complaintId: c.complaintId, effectivePriority: eff, decision: r.decision, officer: r.officer?.officerCode || null });
  }
  return { checked: queue.length, assigned: results.filter((r) => r.officer).length, results };
}

let routingTail = Promise.resolve();
export function withRoutingLock(work) {
  const next = routingTail.then(work, work);
  routingTail = next.catch(() => {});
  return next;
}
export const assignComplaint = c => withRoutingLock(async () => {
  // Process higher-ranked waiting complaints before this arrival.
  await dispatchUnlocked(c._id);
  const current = await Complaint.findById(c._id);
  const officer = current.assignedOfficer ? await User.findById(current.assignedOfficer) : null;
  return { complaint: current, decision: current.assignmentDecision, note: current.assignmentNote, officer };
});
export const dispatchQueue = () => withRoutingLock(dispatchUnlocked);
