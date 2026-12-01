import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { probe, setup, teardown, api, mkUser, mkRestaurant, mkRule, body } from './helpers.js';
import request from 'supertest';
import { createApp } from '../app.js';
import { User, Restaurant, ActivityLog } from '../models/index.js';

const up = await probe('admin');
describe('admin management, stats and authorization matrix', { skip: up ? false : 'MongoDB not available' }, () => {
  let a, admin, c, off, off2, abc, other;
  before(async () => {
    a = api(await setup('admin'));
    admin = await mkUser('admin'); c = await mkUser('consumer', { name: 'Zed Consumer' });
    off = await mkUser('officer', { zone: 'Zone 1', officerCode: 'O1' }); off2 = await mkUser('officer', { zone: 'Zone 1', officerCode: 'O2' });
    abc = await mkRestaurant('ABC'); other = await mkRestaurant('XYZ');
    await mkRule('ABC', 'Zone 1', off.user, off2.user);
    await a.post('/api/complaints', body(abc.restaurant, { description: 'Glass found in my soup bowl' }), c.token);
  });
  after(teardown);

  describe('users', () => {
    it('lists with pagination, search and role filter', async () => {
      const all = await a.get('/api/admin/users?limit=2', admin.token); assert.equal(all.body.items.length, 2); assert.ok(all.body.total >= 6);
      assert.ok(all.body.items.every((u) => u.password === undefined));
      assert.equal((await a.get('/api/admin/users?search=zed', admin.token)).body.total, 1);
      assert.ok((await a.get('/api/admin/users?role=officer', admin.token)).body.items.every((u) => u.role === 'officer'));
      assert.equal((await a.get('/api/admin/users?search=.*', admin.token)).body.total, 0);
      assert.equal((await a.get('/api/admin/users?role=god', admin.token)).status, 400);
    });
    it('deactivates and reactivates a user; the user is locked out immediately', async () => {
      const u = await mkUser('consumer', { email: 'lock@t.test', password: 'Passw0rd!x' });
      assert.equal((await a.patch(`/api/admin/users/${u.user._id}`, { active: false }, admin.token)).status, 200);
      assert.equal((await a.get('/api/auth/me', u.token)).status, 401);
      assert.equal((await a.post('/api/auth/login', { email: 'lock@t.test', password: 'Passw0rd!x' })).status, 403);
      assert.equal((await a.patch(`/api/admin/users/${u.user._id}`, { active: true }, admin.token)).status, 200);
      assert.equal((await a.get('/api/auth/me', u.token)).status, 401);
      const login = await a.post('/api/auth/login', { email: u.user.email, password: u.password });
      assert.equal((await a.get('/api/auth/me', login.body.token)).status, 200);
    });
    it('sends an administrator notification only to its intended recipient', async () => {
      const path = `/api/admin/users/${c.user._id}/notifications`;
      const message = { title: 'Casework update', message: 'Your case has been reviewed.' };
      assert.equal((await a.post(path, message, off.token)).status, 403);
      const sent = await a.post(path, message, admin.token);
      assert.equal(sent.status, 201);
      assert.ok((await a.get('/api/notifications', c.token)).body.items.some(n => n._id === sent.body._id));
      assert.ok((await a.get('/api/notifications', off.token)).body.items.every(n => n._id !== sent.body._id));
    });
    it('cannot change roles, deactivate self, or use bad input', async () => {
      const r = await a.patch(`/api/admin/users/${c.user._id}`, { active: true, role: 'admin' }, admin.token);
      assert.equal(r.status, 200); assert.equal((await User.findById(c.user._id)).role, 'consumer');
      assert.equal((await a.patch(`/api/admin/users/${admin.user._id}`, { active: false }, admin.token)).status, 400);
      assert.equal((await a.patch(`/api/admin/users/${c.user._id}`, {}, admin.token)).status, 400);
      assert.equal((await a.patch('/api/admin/users/xyz', { active: true }, admin.token)).status, 400);
      assert.equal((await a.patch('/api/admin/users/64b000000000000000000001', { active: true }, admin.token)).status, 404);
    });
    it('provisions an additional administrator securely (validated, hashed)', async () => {
      assert.equal((await a.post('/api/admin/users', { name: 'New Admin', email: 'na@t.test', password: 'weak' }, admin.token)).status, 400);
      const ok = await a.post('/api/admin/users', { name: 'New Admin', email: 'na@t.test', password: 'Str0ngPass!' }, admin.token);
      assert.equal(ok.status, 201); assert.equal(ok.body.role, 'admin');
      assert.equal((await a.post('/api/auth/login', { email: 'na@t.test', password: 'Str0ngPass!' })).status, 200);
      assert.equal((await a.post('/api/admin/users', { name: 'Dup', email: 'na@t.test', password: 'Str0ngPass!' }, admin.token)).status, 409);
    });
  });

  describe('officers', () => {
    it('creates officers with validation and unique code/email', async () => {
      const ok = await a.post('/api/admin/officers', { name: 'Officer New', email: 'on@t.test', password: 'Passw0rd!x', zone: 'Zone 9', officerCode: 'fso-99', capacity: 4 }, admin.token);
      assert.equal(ok.status, 201); assert.equal(ok.body.officerCode, 'FSO-99'); assert.equal((await User.findById(ok.body.id)).role, 'officer');
      assert.equal((await a.post('/api/admin/officers', { name: 'Dup', email: 'on2@t.test', password: 'Passw0rd!x', zone: 'Zone 9', officerCode: 'FSO-99' }, admin.token)).status, 409);
      assert.equal((await a.post('/api/admin/officers', { name: 'Dup', email: 'on@t.test', password: 'Passw0rd!x', zone: 'Zone 9', officerCode: 'FSO-98' }, admin.token)).status, 409);
      assert.equal((await a.post('/api/admin/officers', { name: 'Weak', email: 'w@t.test', password: 'weak', zone: 'Zone 9', officerCode: 'FSO-97' }, admin.token)).status, 400);
      assert.equal((await a.post('/api/admin/officers', { name: 'NoZone', email: 'nz@t.test', password: 'Passw0rd!x', officerCode: 'FSO-96' }, admin.token)).status, 400);
      assert.equal((await a.post('/api/admin/officers', { name: 'Cap', email: 'cp@t.test', password: 'Passw0rd!x', zone: 'Z', officerCode: 'FSO-95', capacity: 0 }, admin.token)).status, 400);
    });
    it('lists load and updates availability/capacity/zone with validation', async () => {
      const l = await a.get('/api/admin/officers', admin.token); const o = l.body.find((x) => x.officerCode === 'O1'); assert.equal(o.load, 1); assert.equal(o.password, undefined);
      const r = await a.patch(`/api/admin/officers/${off.user._id}`, { availability: false, capacity: 7, role: 'admin' }, admin.token);
      assert.equal(r.status, 200); const f = await User.findById(off.user._id); assert.equal(f.availability, false); assert.equal(f.capacity, 7); assert.equal(f.role, 'officer');
      assert.equal((await a.patch(`/api/admin/officers/${off.user._id}`, { capacity: -3 }, admin.token)).status, 400);
      assert.equal((await a.patch(`/api/admin/officers/${off.user._id}`, { availability: 'maybe' }, admin.token)).status, 400);
      assert.equal((await a.patch(`/api/admin/officers/${c.user._id}`, { capacity: 3 }, admin.token)).status, 404);
    });
  });

  describe('restaurants', () => {
    let rid;
    it('creates with validation and unique prefix', async () => {
      const ok = await a.post('/api/restaurants', { name: 'Cafe Nova', prefix: 'nov', city: 'Mysuru', contactEmail: 'hello@nova.test', managerName: 'Nova owner', managerEmail: 'owner@nova.test', managerPassword: 'Sample123' }, admin.token);
      assert.equal(ok.status, 201); assert.equal(ok.body.prefix, 'NOV'); rid = ok.body._id;
      assert.equal((await a.post('/api/restaurants', { name: 'Again', prefix: 'NOV', managerName: 'Other owner', managerEmail: 'other@nova.test', managerPassword: 'Sample123' }, admin.token)).status, 409);
      assert.equal((await a.post('/api/restaurants', { name: 'Bad', prefix: 'NO' }, admin.token)).status, 400);
      assert.equal((await a.post('/api/restaurants', { prefix: 'ABX' }, admin.token)).status, 400);
      assert.equal((await a.post('/api/restaurants', { name: 'Bad Mail', prefix: 'BAD', contactEmail: 'nope' }, admin.token)).status, 400);
    });
    it('updates only whitelisted fields (prefix, owner, active cannot be mass-assigned)', async () => {
      const owner = String(abc.owner.user._id);
      const r = await a.patch(`/api/restaurants/${rid}`, { name: 'Cafe Nova 2', city: 'Hubballi', prefix: 'HAX', owner, active: false, _id: 'x', $set: { active: false } }, admin.token);
      assert.equal(r.status, 200); const f = await Restaurant.findById(rid);
      assert.equal(f.name, 'Cafe Nova 2'); assert.equal(f.city, 'Hubballi'); assert.equal(f.prefix, 'NOV'); assert.equal(f.active, true); assert.notEqual(String(f.owner), owner);
      assert.equal((await a.patch(`/api/restaurants/${rid}`, { contactEmail: 'bad' }, admin.token)).status, 400);
      assert.equal((await a.patch('/api/restaurants/nope', { name: 'X Y' }, admin.token)).status, 400);
      assert.equal((await a.patch('/api/restaurants/64b000000000000000000001', { name: 'X Y' }, admin.token)).status, 404);
    });
    it('safely deactivates (no deletion), hides from consumers, blocks new complaints, and can reactivate', async () => {
      const d = await a.post(`/api/restaurants/${rid}/deactivate`, {}, admin.token); assert.equal(d.status, 200); assert.equal(d.body.restaurant.active, false);
      assert.ok(await Restaurant.exists({ _id: rid }));
      assert.equal((await a.get('/api/restaurants?search=nova', c.token)).body.total, 0);
      assert.equal((await a.get('/api/restaurants?search=nova&status=inactive', admin.token)).body.total, 1);
      assert.equal((await a.post('/api/complaints', { restaurant: rid, description: 'Glass found in my soup bowl' }, c.token)).status, 400);
      assert.equal((await a.post(`/api/restaurants/${rid}/activate`, {}, admin.token)).status, 200);
      assert.equal((await a.get('/api/restaurants?search=nova', c.token)).body.total, 1);
    });
    it('consumer listing exposes only public fields; restaurant owners see only their own', async () => {
      const l = (await a.get('/api/restaurants', c.token)).body.items; assert.ok(l.length >= 3); assert.ok(l.every((x) => x.owner === undefined && x.verified === undefined));
      const own = (await a.get('/api/restaurants', abc.owner.token)).body; assert.equal(own.total, 1); assert.equal(own.items[0].prefix, 'ABC');
      assert.equal((await a.get('/api/restaurants?search=.*', admin.token)).body.total, 0);
    });
    it('restaurant owners may edit only their own contact details', async () => {
      const r = await a.patch('/api/restaurants/me', { phone: '+91 80 1234 5678', name: 'Hijack', prefix: 'ZZZ', active: false }, abc.owner.token);
      assert.equal(r.status, 200); const f = await Restaurant.findById(abc.restaurant._id); assert.equal(f.phone, '+91 80 1234 5678'); assert.equal(f.name, 'Resto ABC'); assert.equal(f.prefix, 'ABC'); assert.equal(f.active, true);
      assert.equal((await a.patch('/api/restaurants/me', { phone: 'x' }, abc.owner.token)).status, 400);
      assert.equal((await a.patch('/api/restaurants/me', { phone: '1234567' }, c.token)).status, 403);
    });
  });

  describe('activity log, stats', () => {
    it('records admin actions and paginates', async () => {
      assert.ok(await ActivityLog.exists({ action: 'deactivated', entity: 'Restaurant' }));
      const l = await a.get('/api/admin/activity?limit=3', admin.token); assert.equal(l.body.items.length, 3); assert.ok(l.body.total > 3);
      assert.equal((await a.get('/api/admin/activity?entity=Restaurant', admin.token)).body.items.every((x) => x.entity === 'Restaurant'), true);
    });
    it('returns role-scoped statistics', async () => {
      const ad = (await a.get('/api/stats', admin.token)).body; assert.equal(ad.total, 1); assert.equal(ad.statuses.Assigned, 1); assert.equal(ad.priorities.P1, 1); assert.equal(ad.monthly.length, 6); assert.equal(typeof ad.unassigned, 'number');
      const ro = (await a.get('/api/stats', abc.owner.token)).body; assert.equal(ro.total, 1);
      assert.equal((await a.get('/api/stats', other.owner.token)).body.total, 0);
      assert.equal((await a.get('/api/stats', c.token)).body.total, 1);
      const of = (await a.get('/api/stats', off.token)).body; assert.equal(of.total, 1); assert.equal(of.workload.active, 1); assert.equal(of.workload.capacity, 7);
      assert.equal((await a.get('/api/stats', off2.token)).body.total, 0);
      assert.equal((await a.get('/api/stats')).status, 401);
    });
  });

  describe('authorization matrix', () => {
    const endpoints = [['get', '/api/admin/users'], ['post', '/api/admin/users'], ['patch', '/api/admin/users/64b000000000000000000001'], ['get', '/api/admin/officers'], ['post', '/api/admin/officers'], ['patch', '/api/admin/officers/64b000000000000000000001'], ['get', '/api/admin/routing'], ['put', '/api/admin/routing/ABC'], ['delete', '/api/admin/routing/ABC'], ['get', '/api/admin/queue'], ['post', '/api/admin/queue/dispatch'], ['get', '/api/admin/activity'], ['post', '/api/restaurants'], ['patch', '/api/restaurants/64b000000000000000000001'], ['post', '/api/restaurants/64b000000000000000000001/deactivate']];
    const call = (m, u, t) => (m === 'get' || m === 'delete' ? a[m === 'delete' ? 'del' : 'get'](u, t) : a[m](u, {}, t));
    it('rejects unauthenticated access to every admin endpoint with 401', async () => { for (const [m, u] of endpoints) assert.equal((await call(m, u)).status, 401, `${m} ${u}`); });
    it('rejects consumer, restaurant and officer tokens on every admin endpoint with 403', async () => {
      for (const t of [c.token, abc.owner.token, off2.token]) for (const [m, u] of endpoints) assert.equal((await call(m, u, t)).status, 403, `${m} ${u}`);
    });
    it('unknown API routes return JSON 404', async () => { const r = await a.get('/api/nope', admin.token); assert.equal(r.status, 404); assert.ok(r.body.message); });
    it('malformed JSON returns 400 without leaking a stack trace', async () => {
      const r = await request(createApp()).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
      assert.equal(r.status, 400); assert.equal(JSON.stringify(r.body).includes('at '), false);
    });
  });
});
