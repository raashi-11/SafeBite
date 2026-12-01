import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { probe, setup, teardown, api, mkUser, mkRestaurant, mkRule, body, backdate } from './helpers.js';
import { Complaint, Assignment, RoutingRule, User } from '../models/index.js';

const up = await probe('routing');
describe('routing, fallback, queue, priority, FIFO and aging', { skip: up ? false : 'MongoDB not available' }, () => {
  let a, admin, p1, b1, cen, p2, b2, c, abc, ghi;
  const create = (desc, extra = {}, r = abc) => a.post('/api/complaints', body(r.restaurant, { description: desc, ...extra }), c.token);
  const setOfficer = (o, patch) => User.updateOne({ _id: o.user._id }, patch);
  const reset = async () => { for (const o of [p1, b1, cen, p2, b2]) await setOfficer(o, { availability: true, capacity: 3, active: true }); await setOfficer(cen, { capacity: 50 }); };
  let n = 0; const uniq = (t) => `${t} case number ${++n}`;

  before(async () => {
    a = api(await setup('routing'));
    admin = await mkUser('admin'); c = await mkUser('consumer');
    p1 = await mkUser('officer', { zone: 'Zone 1', officerCode: 'P1' }); b1 = await mkUser('officer', { zone: 'Zone 1', officerCode: 'B1' });
    p2 = await mkUser('officer', { zone: 'Zone 2', officerCode: 'P2' }); b2 = await mkUser('officer', { zone: 'Zone 2', officerCode: 'B2' });
    cen = await mkUser('officer', { zone: 'Central', officerCode: 'CEN', capacity: 50 });
    abc = await mkRestaurant('ABC'); ghi = await mkRestaurant('GHI', 'Ghi Resto', 'Zone 2');
    await mkRule('ABC', 'Zone 1', p1.user, b1.user);
  });
  after(teardown);
  beforeEach(async () => { await reset(); await Complaint.deleteMany({}); await Assignment.deleteMany({}); });

  it('assigns to the primary officer', async () => {
    const r = await create(uniq('Glass found in the soup'));
    assert.equal(r.body.assignment.decision, 'PRIMARY'); assert.equal(r.body.assignment.officer.officerCode, 'P1'); assert.equal(r.body.complaint.zone, 'Zone 1');
  });
  it('falls back to the backup when the primary is unavailable', async () => {
    await setOfficer(p1, { availability: false });
    const r = await create(uniq('Glass found in the soup')); assert.equal(r.body.assignment.decision, 'BACKUP'); assert.equal(r.body.assignment.officer.officerCode, 'B1');
  });
  it('falls back to the backup when the primary is at capacity, and respects capacity', async () => {
    await setOfficer(p1, { capacity: 1 });
    assert.equal((await create(uniq('Glass found in the soup'))).body.assignment.decision, 'PRIMARY');
    const r = await create(uniq('Glass found in the soup')); assert.equal(r.body.assignment.decision, 'BACKUP');
  });
  it('treats an inactive primary as unavailable', async () => {
    await setOfficer(p1, { active: false });
    assert.equal((await create(uniq('Glass found in the soup'))).body.assignment.decision, 'BACKUP');
  });
  it('uses the central fallback when both zone officers are unavailable', async () => {
    await setOfficer(p1, { availability: false }); await setOfficer(b1, { availability: false });
    const r = await create(uniq('Glass found in the soup')); assert.equal(r.body.assignment.decision, 'FALLBACK'); assert.equal(r.body.assignment.officer.officerCode, 'CEN');
  });
  it('uses the central fallback when no routing rule exists for the prefix', async () => {
    const r = await create(uniq('Glass found in the soup'), {}, ghi);
    assert.equal(r.body.assignment.decision, 'CENTRAL_FALLBACK'); assert.equal(r.body.complaint.zone, 'Central');
  });
  it('queues the complaint (Pending, unassigned) when nobody is eligible', async () => {
    for (const o of [p1, b1, cen]) await setOfficer(o, { availability: false });
    const r = await create(uniq('Glass found in the soup'));
    assert.equal(r.body.complaint.status, 'Pending'); assert.equal(r.body.assignment.decision, 'QUEUED'); assert.equal(r.body.complaint.assignedOfficer, undefined);
    const q = await a.get('/api/admin/queue', admin.token); assert.equal(q.body.items.length, 1);
  });
  it('manual-review complaints go to the central desk, or queue if it is unavailable', async () => {
    assert.equal((await create(uniq('I did not enjoy the ambience'))).body.assignment.decision, 'MANUAL_REVIEW');
    await setOfficer(cen, { availability: false });
    assert.equal((await create(uniq('I did not like the music either'))).body.assignment.decision, 'QUEUED');
  });
  it('balances load across central officers by choosing the least loaded', async () => {
    const cen2 = await mkUser('officer', { zone: 'Central', officerCode: 'CEN2', capacity: 50 });
    await setOfficer(p1, { availability: false }); await setOfficer(b1, { availability: false });
    const codes = []; for (let i = 0; i < 4; i++) codes.push((await create(uniq('Glass found in the soup'))).body.assignment.officer.officerCode);
    assert.equal(codes.filter((x) => x === 'CEN').length, 2); assert.equal(codes.filter((x) => x === 'CEN2').length, 2);
    await User.deleteOne({ _id: cen2.user._id });
  });

  describe('queue dispatch', () => {
    const queueUp = async () => { for (const o of [p1, b1, cen]) await setOfficer(o, { availability: false }); };
    it('dispatches by priority, then FIFO, and stops at officer capacity', async () => {
      await queueUp();
      const svc = (await create(uniq('Waiter was rude and slow'))).body.complaint;        // P4, oldest
      const g1 = (await create(uniq('Glass found in the soup'))).body.complaint;          // P1
      const g2 = (await create(uniq('Metal found in the curry'))).body.complaint;         // P1, newer
      const hy = (await create(uniq('Cockroach seen near kitchen'))).body.complaint;      // P2
      await backdate(svc.complaintId, 5); await backdate(g1.complaintId, 4); await backdate(g2.complaintId, 3); await backdate(hy.complaintId, 2);
      await setOfficer(p1, { availability: true, capacity: 3 });
      const r = await a.post('/api/admin/queue/dispatch', {}, admin.token);
      assert.equal(r.status, 200); assert.equal(r.body.checked, 4); assert.equal(r.body.assigned, 3);
      assert.deepEqual(r.body.results.map((x) => x.complaintId), [g1.complaintId, g2.complaintId, hy.complaintId, svc.complaintId]);
      assert.deepEqual(r.body.results.map((x) => x.officer), ['P1', 'P1', 'P1', null]);
      assert.equal((await Complaint.findById(svc._id)).status, 'Pending');
      const q = await a.get('/api/admin/queue', admin.token); assert.equal(q.body.items.length, 1);
    });
    it('serves a waiting high-priority case before a new routine complaint', async () => {
      await queueUp();
      const urgent = (await create(uniq('Glass found in our dinner'))).body.complaint;
      await setOfficer(p1, { capacity: 1, availability: true });
      const routine = await create(uniq('The service was slow'));
      assert.equal(routine.body.complaint.status, 'Pending');
      assert.equal(String((await Complaint.findById(urgent._id)).assignedOfficer), String(p1.user._id));
    });
    it('does not spam history when a still-queued complaint is retried', async () => {
      await queueUp(); const x = (await create(uniq('Glass found in the soup'))).body.complaint;
      const before = (await Complaint.findById(x._id)).history.length;
      await a.post('/api/admin/queue/dispatch', {}, admin.token); await a.post('/api/admin/queue/dispatch', {}, admin.token);
      assert.equal((await Complaint.findById(x._id)).history.length, before);
    });
    it('applies 24-hour aging: one level per full day, and persists promotion on dispatch', async () => {
      await queueUp();
      const old = (await create(uniq('Wrong expiry label printed'))).body.complaint;     // P3
      const fresh = (await create(uniq('Cockroach seen near kitchen'))).body.complaint;  // P2
      const em = (await create(uniq('Waiter was slow'), { urgency: 'Emergency' })).body.complaint; // P1
      await backdate(old.complaintId, 49); await backdate(fresh.complaintId, 23);
      const q = await a.get('/api/admin/queue', admin.token);
      const byId = Object.fromEntries(q.body.items.map((x) => [x.complaintId, x]));
      assert.equal(byId[old.complaintId].effectivePriority, 1); assert.equal(byId[old.complaintId].aged, true);
      assert.equal(byId[fresh.complaintId].effectivePriority, 2); assert.equal(byId[fresh.complaintId].aged, false);
      assert.equal(q.body.items[0].complaintId, old.complaintId, 'oldest aged P1 beats newer P1 (FIFO tie-break)');
      assert.equal(q.body.items[1].complaintId, em.complaintId);
      await setOfficer(p1, { availability: true, capacity: 5 });
      await a.post('/api/admin/queue/dispatch', {}, admin.token);
      const promoted = await Complaint.findById(old._id); assert.equal(promoted.priority, 1);
      assert.ok(promoted.history.some((h) => /aging/i.test(h.note)));
    });
    it('only admins can view or dispatch the queue', async () => {
      for (const u of [c, p1, abc.owner]) { assert.equal((await a.get('/api/admin/queue', u.token)).status, 403); assert.equal((await a.post('/api/admin/queue/dispatch', {}, u.token)).status, 403); }
    });
  });

  describe('routing rule management', () => {
    const put = (prefix, data, t = admin.token) => a.put(`/api/admin/routing/${prefix}`, data, t);
    const rule = (p, b, zone = 'Zone 1') => ({ zone, primaryOfficer: String(p.user._id), backupOfficer: String(b.user._id) });
    it('creates (201) and updates (200) a mapping; Future complaints use the updated rule', async () => {
      const mk = await put('GHI', rule(p2, b2, 'Zone 2')); assert.equal(mk.status, 201);
      assert.equal((await create(uniq('Glass in my food'), {}, ghi)).body.assignment.officer.officerCode, 'P2');
      const up2 = await put('GHI', rule(b2, p2, 'Zone 2')); assert.equal(up2.status, 200);
      assert.equal((await create(uniq('Glass in my food again'), {}, ghi)).body.assignment.officer.officerCode, 'B2');
    });
    it('does NOT silently reassign existing complaints when a rule changes, and keeps assignment history', async () => {
      const x = (await create(uniq('Glass found in the soup'))).body.complaint;
      assert.equal((await put('ABC', rule(b1, p1))).status, 200);
      const after = await Complaint.findById(x._id); assert.equal(String(after.assignedOfficer), String(p1.user._id));
      assert.equal(await Assignment.countDocuments({ complaint: x._id }), 1);
      assert.equal((await create(uniq('Glass found in the curry'))).body.assignment.officer.officerCode, 'B1');
      await put('ABC', rule(p1, b1));
    });
    it('validates prefix format, officer roles, zones, distinct officers and ids', async () => {
      assert.equal((await put('abc', rule(p1, b1))).status, 400);
      assert.equal((await put('AB', rule(p1, b1))).status, 400);
      assert.equal((await put('AB1', rule(p1, b1))).status, 400);
      assert.equal((await put('ABC', rule(p1, p1))).status, 400);
      assert.equal((await put('ABC', rule(p1, b2))).status, 400);
      assert.equal((await put('ABC', { ...rule(p1, b1), backupOfficer: String(c.user._id) })).status, 400);
      assert.equal((await put('ABC', { ...rule(p1, b1), primaryOfficer: 'nope' })).status, 400);
      assert.equal((await put('ABC', { zone: 'Zone 1' })).status, 400);
      await setOfficer(b1, { active: false });
      assert.equal((await put('ABC', rule(p1, b1))).status, 400);
    });
    it('deactivating a rule routes to the central fallback; reactivating restores it', async () => {
      assert.equal((await a.patch('/api/admin/routing/ABC/active', { active: false }, admin.token)).status, 200);
      assert.equal((await create(uniq('Glass found in the soup'))).body.assignment.decision, 'CENTRAL_FALLBACK');
      assert.equal((await a.patch('/api/admin/routing/ABC/active', { active: true }, admin.token)).status, 200);
      assert.equal((await create(uniq('Glass found in the curry'))).body.assignment.decision, 'PRIMARY');
      assert.equal((await a.patch('/api/admin/routing/ABC/active', { active: 'yes' }, admin.token)).status, 400);
      assert.equal((await a.patch('/api/admin/routing/ZZZ/active', { active: true }, admin.token)).status, 404);
    });
    it('deletes a mapping; unknown prefixes 404; non-admins are forbidden', async () => {
      await put('JKL', rule(p2, b2, 'Zone 2'));
      assert.equal((await a.del('/api/admin/routing/JKL', admin.token)).status, 200); assert.equal(await RoutingRule.exists({ prefix: 'JKL' }), null);
      assert.equal((await a.del('/api/admin/routing/JKL', admin.token)).status, 404);
      for (const u of [c, p1, abc.owner]) { assert.equal((await put('JKL', rule(p2, b2, 'Zone 2'), u.token)).status, 403); assert.equal((await a.get('/api/admin/routing', u.token)).status, 403); }
    });
    it('lists rules with officers for the admin UI', async () => {
      const r = await a.get('/api/admin/routing', admin.token); assert.equal(r.status, 200); assert.ok(r.body.routes.length >= 2); assert.ok(r.body.officers.length >= 5);
    });
  });
});
