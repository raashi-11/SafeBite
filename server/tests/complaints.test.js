import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { probe, setup, teardown, api, mkUser, mkRestaurant, mkRule, body, backdate } from './helpers.js';
import { Complaint, Notification, Assignment, Restaurant } from '../models/index.js';
import { validateComplaintId } from '../utils/rules.js';

const up = await probe('complaints');
describe('complaint workflow, authorization and data isolation', { skip: up ? false : 'MongoDB not available' }, () => {
  let a, admin, p1, b1, central, other, c1, c2, abc, xyz, ex1;
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const create = (t, extra = {}, r = abc) => a.post('/api/complaints', body(r.restaurant, extra), t);

  before(async () => {
    a = api(await setup('complaints'));
    admin = await mkUser('admin');
    p1 = await mkUser('officer', { zone: 'Zone 1', officerCode: 'P-1', capacity: 50 }); b1 = await mkUser('officer', { zone: 'Zone 1', officerCode: 'B-1', capacity: 50 });
    central = await mkUser('officer', { zone: 'Central', officerCode: 'CEN', capacity: 50 }); other = await mkUser('officer', { zone: 'Zone 2', officerCode: 'O-2' });
    c1 = await mkUser('consumer'); c2 = await mkUser('consumer');
    abc = await mkRestaurant('ABC'); xyz = await mkRestaurant('XYZ', 'Other Resto', 'Zone 2');
    await mkRule('ABC', 'Zone 1', p1.user, b1.user);
  });
  after(teardown);

  describe('creation, classification, priority and SLA', () => {
    it('generates a valid ID, classifies, prioritises, sets SLA, assigns to primary and notifies', async () => {
      const r = await create(c1.token, { description: 'I found a piece of glass in my soup' });
      assert.equal(r.status, 201);
      const c = r.body.complaint;
      assert.equal(validateComplaintId(c.complaintId).valid, true); assert.match(c.complaintId, new RegExp(`^COMP-${today}-ABC\\d{4}$`));
      assert.equal(c.category, 'Foreign-Object'); assert.equal(c.priority, 1); assert.equal(c.status, 'Assigned');
      assert.equal(r.body.assignment.decision, 'PRIMARY'); assert.equal(String(c.assignedOfficer), String(p1.user._id));
      const h = (new Date(c.slaDeadline) - new Date(c.createdAt)) / 3600000; assert.ok(Math.abs(h - 48) < 0.1);
      assert.ok(c.history.length >= 2);
      assert.ok(await Notification.exists({ user: c1.user._id, title: 'Complaint received' }));
      assert.ok(await Notification.exists({ user: p1.user._id, title: 'New complaint assigned' }));
      assert.ok(await Notification.exists({ user: abc.owner.user._id, title: 'New complaint received' }));
    });
    it('accepts a client-supplied valid ID and returns 409 for a duplicate ID', async () => {
      const id = `COMP-${today}-ABC9999`;
      assert.equal((await create(c1.token, { complaintId: id })).status, 201);
      const dup = await create(c2.token, { complaintId: id });
      assert.equal(dup.status, 409);
    });
    it('rejects malformed IDs, impossible dates, future dates and prefix mismatches', async () => {
      assert.equal((await create(c1.token, { complaintId: 'COMP-2026-ABC1' })).status, 400);
      assert.equal((await create(c1.token, { complaintId: 'COMP-20260230-ABC1234' })).status, 400);
      assert.equal((await create(c1.token, { complaintId: 'COMP-20991231-ABC1234' })).status, 400);
      const mism = await create(c1.token, { complaintId: `COMP-${today}-XYZ1234` });
      assert.equal(mism.status, 400); assert.match(mism.body.message, /prefix/i);
      assert.equal((await create(c1.token, { complaintId: 12345 })).status, 400);
    });
    it('validates restaurant, description, urgency and images', async () => {
      assert.equal((await a.post('/api/complaints', { restaurant: 'nope', description: 'long enough description' }, c1.token)).status, 400);
      assert.equal((await a.post('/api/complaints', { restaurant: '64b000000000000000000001', description: 'long enough description' }, c1.token)).status, 400);
      assert.equal((await create(c1.token, { description: 'short' })).status, 400);
      assert.equal((await create(c1.token, { description: 'x'.repeat(2001) })).status, 400);
      assert.equal((await create(c1.token, { urgency: 'Whenever' })).status, 400);
      assert.equal((await create(c1.token, { images: ['https://evil.test/a.png'] })).status, 400);
      assert.equal((await create(c1.token, { images: 'x' })).status, 400);
    });
    it('prevents identical resubmission within 24 hours', async () => {
      const d = 'The waiter was extremely rude to us today';
      assert.equal((await create(c1.token, { description: d })).status, 201);
      assert.equal((await create(c1.token, { description: d })).status, 409);
      assert.equal((await create(c2.token, { description: d })).status, 201);
    });
    it('applies category priorities and emergency override', async () => {
      const mk = async (description, urgency) => (await create(c2.token, { description, urgency })).body.complaint;
      const svc = await mk('The staff were slow and the service was bad', 'Normal');
      assert.equal(svc.category, 'Service'); assert.equal(svc.priority, 4);
      const hyg = await mk('There were cockroach near the kitchen counter', 'Normal'); assert.equal(hyg.priority, 2);
      const lab = await mk('The packet had a wrong expiry label printed', 'Normal'); assert.equal(lab.category, 'Mislabeling'); assert.equal(lab.priority, 3);
      const adu = await mk('I think the milk was diluted with water', 'Normal'); assert.equal(adu.category, 'Adulteration'); assert.equal(adu.priority, 1);
      const em = await mk('The waiter was slow again today at dinner', 'Emergency'); assert.equal(em.priority, 1);
      assert.ok(Math.abs((new Date(em.slaDeadline) - new Date(em.createdAt)) / 3600000 - 24) < 0.1);
    });
    it('sends unclassified descriptions to manual review at the central desk', async () => {
      const r = await create(c2.token, { description: 'I simply did not enjoy the ambience here' });
      assert.equal(r.body.complaint.manualReview, true); assert.equal(r.body.assignment.decision, 'MANUAL_REVIEW');
      assert.equal(String(r.body.complaint.assignedOfficer), String(central.user._id));
    });
    it('only consumers may submit complaints', async () => {
      for (const u of [admin, p1, abc.owner]) assert.equal((await create(u.token)).status, 403);
      assert.equal((await create(undefined)).status, 401);
    });
    it('refuses complaints about a deactivated restaurant', async () => {
      const r = await mkRestaurant('OFF'); await Restaurant.updateOne({ _id: r.restaurant._id }, { active: false });
      assert.equal((await create(c1.token, {}, r)).status, 400);
    });
  });

  describe('data isolation and role access', () => {
    let mine;
    before(async () => { mine = (await create(c1.token, { description: 'Hair found in the sandwich served to me' })).body.complaint; });
    it('consumer sees only their own complaints and cannot open another consumer\'s', async () => {
      const list = await a.get('/api/complaints?limit=100', c1.token);
      assert.ok(list.body.items.length > 0); assert.ok(list.body.items.every((x) => String(x.consumer._id) === String(c1.user._id)));
      assert.equal((await a.get(`/api/complaints/${mine._id}`, c2.token)).status, 403);
      assert.equal((await a.get(`/api/complaints/${mine._id}`, c1.token)).status, 200);
    });
    it('restaurant sees only its own complaints, without consumer identity', async () => {
      const list = await a.get('/api/complaints?limit=100', abc.owner.token);
      assert.ok(list.body.items.length > 0); assert.ok(list.body.items.every((x) => String(x.restaurant._id) === String(abc.restaurant._id) && x.consumer === undefined));
      assert.equal((await a.get(`/api/complaints/${mine._id}`, xyz.owner.token)).status, 403);
      const d = await a.get(`/api/complaints/${mine._id}`, abc.owner.token);
      assert.equal(d.status, 200); assert.equal(d.body.complaint.consumer, undefined);
      assert.equal((await a.get(`/api/complaints?restaurant=${xyz.restaurant._id}`, abc.owner.token)).body.total, 0);
    });
    it('officer sees only cases assigned to them', async () => {
      const list = await a.get('/api/complaints?limit=100', p1.token);
      assert.ok(list.body.items.every((x) => String(x.assignedOfficer._id) === String(p1.user._id)));
      assert.equal((await a.get(`/api/complaints/${mine._id}`, other.token)).status, 403);
      assert.equal((await a.get(`/api/complaints/${mine._id}`, p1.token)).status, 200);
    });
    it('admin can see everything and filter by officer; others cannot use the officer filter', async () => {
      assert.equal((await a.get(`/api/complaints/${mine._id}`, admin.token)).status, 200);
      const f = await a.get(`/api/complaints?officer=${p1.user._id}`, admin.token); assert.equal(f.status, 200); assert.ok(f.body.total > 0);
      assert.equal((await a.get(`/api/complaints?officer=${p1.user._id}`, c1.token)).status, 403);
      assert.equal((await a.get('/api/complaints?unassigned=true', p1.token)).status, 403);
    });
    it('requires authentication and valid identifiers', async () => {
      assert.equal((await a.get('/api/complaints')).status, 401);
      assert.equal((await a.get('/api/complaints/not-an-id', admin.token)).status, 400);
      assert.equal((await a.get('/api/complaints/64b000000000000000000001', admin.token)).status, 404);
    });
  });

  describe('search, filters, sorting and pagination', () => {
    before(async () => {
      await create(c2.token, { description: 'Stone found in the rice at lunch' });
      await create(c2.token, { description: 'Lunch buffet had unclean plates and dirt everywhere' });
    });
    it('searches by text and by complaint ID', async () => {
      const r = await a.get('/api/complaints?search=stone', admin.token); assert.ok(r.body.total >= 1); assert.ok(r.body.items.every((x) => /stone/i.test(x.description)));
      const one = (await a.get('/api/complaints?limit=1', admin.token)).body.items[0];
      assert.equal((await a.get(`/api/complaints?search=${one.complaintId}`, admin.token)).body.items[0].complaintId, one.complaintId);
    });
    it('treats regex metacharacters literally and does not crash or match everything', async () => {
      for (const s of ['.*', '(a+)+$', '[', '\\', '^', '$', '(?=x)', '{1,}', '|', '*']) {
        const r = await a.get(`/api/complaints?search=${encodeURIComponent(s)}`, admin.token);
        assert.equal(r.status, 200, `search "${s}"`); assert.equal(r.body.total, 0, `search "${s}"`);
      }
      assert.equal((await a.get(`/api/complaints?search=${'a'.repeat(101)}`, admin.token)).status, 400);
    });
    it('rejects NoSQL operator injection through query strings', async () => {
      assert.equal((await a.get('/api/complaints?status[$ne]=Resolved', admin.token)).status, 400);
      assert.equal((await a.get('/api/complaints?search[$regex]=.*', admin.token)).status, 400);
      assert.equal((await a.get('/api/complaints?priority[$gt]=0', admin.token)).status, 400);
    });
    it('filters by category, priority, status, restaurant and date range', async () => {
      const cat = await a.get('/api/complaints?category=Foreign-Object&limit=100', admin.token); assert.ok(cat.body.total > 0 && cat.body.items.every((x) => x.category === 'Foreign-Object'));
      const pri = await a.get('/api/complaints?priority=4&limit=100', admin.token); assert.ok(pri.body.items.every((x) => x.priority === 4));
      const st = await a.get('/api/complaints?status=Assigned&limit=100', admin.token); assert.ok(st.body.items.every((x) => x.status === 'Assigned'));
      assert.equal((await a.get(`/api/complaints?restaurant=${xyz.restaurant._id}`, admin.token)).body.total, 0);
      const iso = new Date().toISOString().slice(0, 10), tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10), yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      assert.ok((await a.get(`/api/complaints?from=${iso}&to=${iso}`, admin.token)).body.total > 0);
      assert.equal((await a.get(`/api/complaints?from=${tomorrow}`, admin.token)).body.total, 0);
      assert.equal((await a.get(`/api/complaints?to=${yesterday}`, admin.token)).body.total, 0);
      assert.equal((await a.get('/api/complaints?from=banana', admin.token)).status, 400);
      for (const bad of ['status=Nope', 'category=Nope', 'priority=9', 'priority=abc']) assert.equal((await a.get(`/api/complaints?${bad}`, admin.token)).status, 400, bad);
    });
    it('paginates on the server and sorts', async () => {
      const total = await Complaint.countDocuments();
      const p1r = await a.get('/api/complaints?limit=3&page=1', admin.token), p2r = await a.get('/api/complaints?limit=3&page=2', admin.token);
      assert.equal(p1r.body.items.length, 3); assert.equal(p1r.body.total, total); assert.equal(p1r.body.pages, Math.ceil(total / 3));
      assert.equal(p1r.body.items.some((x) => p2r.body.items.some((y) => y._id === x._id)), false);
      const s = await a.get('/api/complaints?sort=priority&order=asc&limit=100', admin.token);
      const ps = s.body.items.map((x) => x.priority); assert.deepEqual(ps, [...ps].sort((x, y) => x - y));
      assert.equal((await a.get('/api/complaints?sort=password', admin.token)).status, 400);
      assert.equal((await a.get('/api/complaints?limit=1000', admin.token)).status, 400);
      assert.equal((await a.get('/api/complaints?page=0', admin.token)).status, 400);
    });
  });

  it('records the system priority, challenges a mismatched suggestion and audits authorised overrides', async () => {
    const incidentAt = new Date(Date.now() - 60000).toISOString();
    const r = await create(c1.token, { incidentAt, description: 'The kitchen was dirty and a diner was hospitalized.', priority: 4, suggestedCategory: 'Service' });
    assert.equal(r.status, 201);
    const c = r.body.complaint;
    assert.equal(c.category, 'Hygiene'); assert.equal(c.priority, 1); assert.match(c.priorityReason, /severe/);
    assert.equal(c.incidentAt, incidentAt);
    const path = `/api/complaints/${c._id}/priority`, update = { priority: 2, reason: 'Officer reviewed inspection findings' };
    for (const u of [c1, abc.owner, other]) assert.equal((await a.patch(path, update, u.token)).status, 403);
    assert.equal((await a.patch(path, { priority: 2 }, p1.token)).status, 400);
    const changed = await a.patch(path, update, p1.token);
    assert.equal(changed.status, 200);
    assert.equal(changed.body.priorityHistory.at(-1).from, 1);
    assert.equal(changed.body.priorityHistory.at(-1).by, String(p1.user._id));
  });

  it('tracks a corrective request, review, escalation and administrator reopening', async () => {
    const c = (await create(c1.token, { description: 'Found glass in our lunch order today' })).body.complaint;
    const path = `/api/complaints/${c._id}`;
    assert.equal((await a.post(path + '/notes', { note: 'Interviewed the shift manager' }, other.token)).status, 403);
    assert.equal((await a.post(path + '/notes', { note: 'Interviewed the shift manager' }, p1.token)).status, 201);
    assert.equal((await a.post(path + '/inspections', { findings: 'Inspected the serving area' }, p1.token)).status, 201);
    assert.equal((await a.patch(path + '/status', { status: 'Awaiting Restaurant Response', note: 'Document the cleanup' }, p1.token)).status, 200);
    const response = await a.patch(path + '/response', { response: 'Cleaned the serving area' }, abc.owner.token);
    assert.equal(response.body.status, 'Under Review');
    assert.equal(response.body.responseHistory.length, 1);
    assert.equal((await a.patch(path + '/status', { status: 'Escalated' }, p1.token)).status, 400);
    assert.equal((await a.patch(path + '/status', { status: 'Escalated', note: 'Requires a second inspection' }, p1.token)).status, 200);
    assert.equal((await a.patch(path + '/status', { status: 'In Progress' }, p1.token)).status, 403);
    assert.equal((await a.patch(path + '/status', { status: 'In Progress' }, admin.token)).status, 200);
    assert.ok(await Notification.exists({ user: admin.user._id, title: 'Complaint escalated' }));
  });

  describe('status updates, restaurant response, inspection, feedback and PDF', () => {
    let cm, id;
    before(async () => { cm = (await create(c1.token, { description: 'Metal piece found in my curry dish' })).body.complaint; id = cm._id; });
    it('blocks officers who are not assigned, plus consumers and restaurants, from changing status', async () => {
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'In Progress' }, other.token)).status, 403);
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'In Progress' }, c1.token)).status, 403);
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'In Progress' }, abc.owner.token)).status, 403);
    });
    it('rejects an inspection report before any inspection exists (PDF 404) and invalid inspection input', async () => {
      assert.equal((await a.get(`/api/complaints/${id}/report`, p1.token)).status, 404);
      assert.equal((await a.post(`/api/complaints/${id}/inspections`, { findings: 'short' }, p1.token)).status, 400);
      assert.equal((await a.post(`/api/complaints/${id}/inspections`, { findings: 'Long enough findings text', result: 'Maybe' }, p1.token)).status, 400);
      assert.equal((await a.post(`/api/complaints/${id}/inspections`, { findings: 'Long enough findings text', inspectionDate: '2999-01-01' }, p1.token)).status, 400);
      for (const u of [other, c1, abc.owner]) assert.equal((await a.post(`/api/complaints/${id}/inspections`, { findings: 'Long enough findings text' }, u.token)).status, 403);
    });
    it('officer records an inspection: complaint moves to In Progress and parties are notified', async () => {
      const r = await a.post(`/api/complaints/${id}/inspections`, { findings: 'Kitchen counters contaminated with metal shavings', result: 'Violation Found', recommendations: 'Replace the grater and retrain staff' }, p1.token);
      assert.equal(r.status, 201);
      const d = await a.get(`/api/complaints/${id}`, p1.token);
      assert.equal(d.body.complaint.status, 'In Progress'); assert.equal(d.body.inspections.length, 1);
      assert.ok(await Notification.exists({ user: abc.owner.user._id, title: 'Inspection recorded' }));
      assert.ok(await Notification.exists({ user: c1.user._id, title: 'Inspection recorded' }));
    });
    it('restaurant submits a response and corrective action; others cannot', async () => {
      const r = await a.patch(`/api/complaints/${id}/response`, { response: 'We have replaced the equipment.', correctiveAction: 'Staff retraining on 12 Dec' }, abc.owner.token);
      assert.equal(r.status, 200); assert.equal(r.body.correctiveAction, 'Staff retraining on 12 Dec');
      assert.ok(await Notification.exists({ user: c1.user._id, title: 'Restaurant response received' }));
      assert.equal((await a.patch(`/api/complaints/${id}/response`, { response: 'We have replaced the equipment.' }, xyz.owner.token)).status, 403);
      assert.equal((await a.patch(`/api/complaints/${id}/response`, { response: 'x' }, abc.owner.token)).status, 400);
      for (const u of [c1, p1, admin]) assert.equal((await a.patch(`/api/complaints/${id}/response`, { response: 'Valid response text' }, u.token)).status, 403);
    });
    it('enforces valid status transitions and requires a note to close', async () => {
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'Bogus' }, p1.token)).status, 400);
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'Assigned' }, p1.token)).status, 400);
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'Resolved' }, p1.token)).status, 400);
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'Information Requested', note: 'Need receipt' }, p1.token)).status, 200);
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'In Progress' }, p1.token)).status, 200);
    });
    it('feedback is blocked until resolved, then allowed exactly once with valid rating', async () => {
      assert.equal((await a.post(`/api/complaints/${id}/feedback`, { rating: 5 }, c1.token)).status, 400);
      const r = await a.patch(`/api/complaints/${id}/status`, { status: 'Resolved', note: 'Corrective action verified' }, p1.token);
      assert.equal(r.status, 200); assert.ok(r.body.closedAt);
      assert.ok(await Notification.exists({ user: c1.user._id, title: 'Complaint updated', message: /Resolved/ }));
      assert.ok(await Notification.exists({ user: abc.owner.user._id, title: 'Complaint updated', message: /Resolved/ }));
      assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'In Progress' }, p1.token)).status, 400);
      assert.equal((await a.post(`/api/complaints/${id}/feedback`, { rating: 6 }, c1.token)).status, 400);
      assert.equal((await a.post(`/api/complaints/${id}/feedback`, { rating: 5 }, c2.token)).status, 403);
      assert.equal((await a.post(`/api/complaints/${id}/feedback`, { rating: 4, comment: 'Quick and thorough' }, c1.token)).status, 201);
      assert.equal((await a.post(`/api/complaints/${id}/feedback`, { rating: 4 }, c1.token)).status, 409);
      assert.equal((await a.post(`/api/complaints/${id}/inspections`, { findings: 'Long enough findings text' }, p1.token)).status, 400);
    });
    it('produces a PDF inspection report only for authorised users', async () => {
      for (const u of [c1, abc.owner, p1, admin]) {
        const r = await a.get(`/api/complaints/${id}/report`, u.token).buffer(true).parse((res, cb) => { const ch = []; res.on('data', (d) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); });
        assert.equal(r.status, 200); assert.match(r.headers['content-type'], /application\/pdf/); assert.equal(r.body.subarray(0, 5).toString(), '%PDF-'); assert.ok(r.body.length > 1500);
      }
      for (const u of [c2, xyz.owner, other]) assert.equal((await a.get(`/api/complaints/${id}/report`, u.token)).status, 403);
      assert.equal((await a.get(`/api/complaints/${id}/report`)).status, 401);
      assert.equal((await a.get(`/api/complaints/${id}/report?inspectionId=zzz`, admin.token)).status, 400);
    });
    it('keeps a complete status history including who acted', async () => {
      const d = (await a.get(`/api/complaints/${id}`, admin.token)).body;
      const notes = d.complaint.history.map((h) => h.status);
      assert.ok(['Pending', 'Assigned', 'In Progress', 'Information Requested', 'Resolved'].every((s) => notes.includes(s)));
      assert.ok(d.complaint.history.some((h) => h.by?.role === 'officer'));
    });
    it('admin can reject a pending complaint but cannot jump it to In Progress', async () => {
      await Promise.all([p1, b1, central].map((o) => o.user.updateOne({ availability: false })));
      const q = (await create(c2.token, { description: 'Waiter was rude and slow at the counter' })).body.complaint;
      assert.equal(q.status, 'Pending');
      assert.equal((await a.patch(`/api/complaints/${q._id}/status`, { status: 'In Progress' }, admin.token)).status, 400);
      assert.equal((await a.patch(`/api/complaints/${q._id}/status`, { status: 'Rejected', note: 'Duplicate report' }, admin.token)).status, 200);
      await Promise.all([p1, b1, central].map((o) => o.user.updateOne({ availability: true })));
    });
    it('admin manual assignment keeps assignment history and validates the target officer', async () => {
      const x = (await create(c2.token, { description: 'Plastic wrapper found in the salad bowl' })).body.complaint;
      assert.equal((await a.post(`/api/complaints/${x._id}/assign`, { officerId: other.user._id }, p1.token)).status, 403);
      assert.equal((await a.post(`/api/complaints/${x._id}/assign`, { officerId: c1.user._id }, admin.token)).status, 400);
      assert.equal((await a.post(`/api/complaints/${x._id}/assign`, { officerId: 'bad' }, admin.token)).status, 400);
      assert.equal((await a.post(`/api/complaints/${x._id}/assign`, { officerId: other.user._id }, admin.token)).status, 400);
      assert.equal((await a.post(`/api/complaints/${x._id}/assign`, { officerId: other.user._id, note: 'Local follow-up investigation' }, admin.token)).status, 200);
      const hist = await Assignment.find({ complaint: x._id }).sort('createdAt');
      assert.equal(hist.length, 2); assert.equal(hist[0].active, false); assert.equal(hist[1].active, true); assert.equal(hist[1].decision, 'MANUAL');
      assert.equal((await a.get(`/api/complaints/${x._id}`, other.token)).status, 200);
      assert.equal((await a.get(`/api/complaints/${x._id}`, p1.token)).status, 403);
    });
  });
});
