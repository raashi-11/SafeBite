import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { io as connect } from 'socket.io-client';
import { probe, setup, teardown, api, mkUser, mkRestaurant, mkRule, body, sleep } from './helpers.js';
import { createApp } from '../app.js';
import { attachSocket } from '../socket.js';
import { Notification } from '../models/index.js';

const up = await probe('notifications');
describe('notifications (MongoDB + Socket.IO)', { skip: up ? false : 'MongoDB not available' }, () => {
  let a, server, port, io, c1, c2, off, abc, admin;
  const sockets = [];
  const open = (token) => new Promise((resolve, reject) => {
    const s = connect(`http://127.0.0.1:${port}`, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.received = []; s.on('notification', (n) => s.received.push(n));
    s.on('connect', () => resolve(s)); s.on('connect_error', (e) => reject(e)); sockets.push(s);
  });
  before(async () => {
    const app = await setup('notifications'); a = api(app);
    server = http.createServer(app); io = attachSocket(server);
    await new Promise((r) => server.listen(0, '127.0.0.1', r)); port = server.address().port;
    admin = await mkUser('admin'); c1 = await mkUser('consumer'); c2 = await mkUser('consumer');
    off = await mkUser('officer', { zone: 'Zone 1', officerCode: 'O1' }); const bk = await mkUser('officer', { zone: 'Zone 1', officerCode: 'O2' });
    abc = await mkRestaurant('ABC'); await mkRule('ABC', 'Zone 1', off.user, bk.user);
  });
  after(async () => { sockets.forEach((s) => s.close()); io.close(); await new Promise((r) => server.close(r)); await teardown(); });

  it('rejects socket connections without a valid JWT', async () => {
    await assert.rejects(() => open('bad-token'), /unauthorized/); await assert.rejects(() => open(''), /unauthorized/);
  });
  it('delivers real-time events only to the intended users and persists them', async () => {
    const [s1, s2, so, sr] = await Promise.all([open(c1.token), open(c2.token), open(off.token), open(abc.owner.token)]);
    const r = await a.post('/api/complaints', body(abc.restaurant, { description: 'There was glass in my juice' }), c1.token);
    assert.equal(r.status, 201); await sleep(400);
    assert.ok(s1.received.some((n) => n.title === 'Complaint received')); assert.ok(s1.received.some((n) => n.title === 'Complaint assigned'));
    assert.ok(so.received.some((n) => n.title === 'New complaint assigned')); assert.ok(sr.received.some((n) => n.title === 'New complaint received'));
    assert.equal(s2.received.length, 0, 'another consumer must not receive these events');
    assert.ok(s1.received.every((n) => String(n.user) === String(c1.user._id)));
    await a.patch(`/api/complaints/${r.body.complaint._id}/status`, { status: 'In Progress' }, off.token); await sleep(300);
    assert.ok(s1.received.some((n) => /In Progress/.test(n.message))); assert.ok(sr.received.some((n) => /In Progress/.test(n.message)));
    assert.equal(await Notification.countDocuments({ user: c2.user._id }), 0);
  });
  it('lists only the caller\'s notifications with an unread counter and pagination', async () => {
    const l = await a.get('/api/notifications?limit=1', c1.token); assert.equal(l.status, 200); assert.equal(l.body.items.length, 1); assert.ok(l.body.unread >= 3);
    assert.ok((await a.get('/api/notifications?limit=100', c1.token)).body.items.every((n) => String(n.user) === String(c1.user._id)));
    assert.equal((await a.get('/api/notifications', c2.token)).body.total, 0);
    assert.equal((await a.get('/api/notifications')).status, 401);
  });
  it('marks a notification read; other users cannot touch it', async () => {
    const n = (await a.get('/api/notifications?unread=true', c1.token)).body.items[0];
    assert.equal((await a.patch(`/api/notifications/${n._id}/read`, {}, c2.token)).status, 404);
    assert.equal((await Notification.findById(n._id)).read, false);
    const ok = await a.patch(`/api/notifications/${n._id}/read`, {}, c1.token); assert.equal(ok.status, 200); assert.equal(ok.body.read, true);
    assert.equal((await a.patch('/api/notifications/bad/read', {}, c1.token)).status, 400);
  });
  it('marks all as read without affecting other users', async () => {
    const before = (await a.get('/api/notifications', off.token)).body.unread; assert.ok(before > 0);
    assert.equal((await a.patch('/api/notifications/read-all', {}, c1.token)).status, 200);
    assert.equal((await a.get('/api/notifications', c1.token)).body.unread, 0);
    assert.equal((await a.get('/api/notifications', off.token)).body.unread, before);
  });
  it('notifies the consumer on assignment, restaurant response and resolution', async () => {
    const r = await a.post('/api/complaints', body(abc.restaurant, { description: 'Hair found in the pasta dish' }), c1.token);
    const id = r.body.complaint._id;
    await a.patch(`/api/complaints/${id}/response`, { response: 'We are investigating this.' }, abc.owner.token);
    assert.equal((await a.post(`/api/complaints/${id}/inspections`, { findings: 'Verified the corrective changes' }, off.token)).status, 201);
    assert.equal((await a.patch(`/api/complaints/${id}/status`, { status: 'Resolved', note: 'Verified and closed' }, off.token)).status, 200);
    const titles = (await Notification.find({ user: c1.user._id })).map((n) => n.title);
    for (const t of ['Complaint assigned', 'Restaurant response received', 'Complaint updated']) assert.ok(titles.includes(t), t);
    assert.ok(await Notification.exists({ user: off.user._id, title: 'Restaurant responded' }));
  });
});
