import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { probe, setup, teardown, api, mkUser, sleep } from './helpers.js';
import { User, Restaurant } from '../models/index.js';
import { outbox } from '../services/mailer.js';

const up = await probe('auth');
describe('authentication', { skip: up ? false : 'MongoDB not available' }, () => {
  let a;
  before(async () => { a = api(await setup('auth')); });
  after(teardown);
  async function provision(b) {
    const admin = await mkUser('admin');
    return a.post('/api/restaurants', { name: b.restaurantName, prefix: b.restaurantPrefix, managerName: b.name, managerEmail: b.email, managerPassword: b.password }, admin.token);
  }

  it('registers a consumer, returns a JWT and never returns/stores a plain password', async () => {
    const r = await a.post('/api/auth/register', { name: 'Asha', email: 'Asha@Mail.test', password: 'Secret123' });
    assert.equal(r.status, 201); assert.ok(r.body.token); assert.equal(r.body.user.role, 'consumer'); assert.equal(r.body.user.email, 'asha@mail.test');
    assert.equal(JSON.stringify(r.body).includes('Secret123'), false);
    const u = await User.findOne({ email: 'asha@mail.test' }).select('+password');
    assert.match(u.password, /^\$2[aby]\$/);
  });
  it('allows an admin to provision a linked manager who can log in', async () => {
    const r = await provision({ name: 'Ravi', email: 'ravi@r.test', password: 'Secret123', restaurantName: 'Ravi Cafe', restaurantPrefix: 'rvc' });
    assert.equal(r.status, 201);
    const login = await a.post('/api/auth/login', { email: 'ravi@r.test', password: 'Secret123' });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.restaurant, r.body._id);
    assert.equal(login.body.user.id, r.body.owner);
  });
  it('rejects duplicate email (409), weak password, bad email', async () => {
    assert.equal((await a.post('/api/auth/register', { name: 'X Y', email: 'asha@mail.test', password: 'Secret123' })).status, 409);
    assert.equal((await a.post('/api/auth/register', { name: 'X Y', email: 'n1@mail.test', password: 'short' })).status, 400);
    assert.equal((await a.post('/api/auth/register', { name: 'X Y', email: 'n1@mail.test', password: 'allletters' })).status, 400);
    assert.equal((await a.post('/api/auth/register', { name: 'X Y', email: 'not-an-email', password: 'Secret123' })).status, 400);
  });
  it('blocks self-registration as admin or officer', async () => {
    for (const role of ['admin', 'officer', 'restaurant']) {
      const r = await a.post('/api/auth/register', { name: 'Evil', email: `${role}@evil.test`, password: 'Secret123', role });
      assert.equal(r.status, 400); assert.equal(await User.exists({ email: `${role}@evil.test` }), null);
    }
  });
  it('validates restaurant prefix and rejects a duplicate prefix without creating an orphan user', async () => {
    const base = { name: 'Dup', password: 'Secret123', role: 'restaurant', restaurantName: 'Dup Cafe' };
    assert.equal((await provision({ ...base, email: 'd1@r.test', restaurantPrefix: 'AB' })).status, 400);
    assert.equal((await provision({ ...base, email: 'd2@r.test', restaurantPrefix: 'AB1' })).status, 400);
    const r = await provision({ ...base, email: 'd3@r.test', restaurantPrefix: 'RVC' });
    assert.equal(r.status, 409); assert.equal(await User.exists({ email: 'd3@r.test' }), null);
  });
  it('rolls back the user when restaurant creation fails (no orphan records)', async () => {
    const m = mock.method(Restaurant, 'create', async () => { throw new Error('simulated db failure'); });
    try {
      const r = await provision({ name: 'Fail', email: 'fail@r.test', password: 'Secret123', role: 'restaurant', restaurantName: 'Fail Cafe', restaurantPrefix: 'FLC' });
      assert.equal(r.status, 500); assert.equal(r.body.message, 'simulated db failure');
    } finally { m.mock.restore(); }
    assert.equal(await User.exists({ email: 'fail@r.test' }), null); assert.equal(await Restaurant.exists({ prefix: 'FLC' }), null);
  });

  it('logs in with valid credentials and rejects invalid ones with the same message', async () => {
    const ok = await a.post('/api/auth/login', { email: 'asha@mail.test', password: 'Secret123' });
    assert.equal(ok.status, 200); assert.ok(ok.body.token);
    const wrong = await a.post('/api/auth/login', { email: 'asha@mail.test', password: 'Wrong1234' });
    const none = await a.post('/api/auth/login', { email: 'nobody@mail.test', password: 'Wrong1234' });
    assert.equal(wrong.status, 401); assert.equal(none.status, 401); assert.equal(wrong.body.message, none.body.message);
  });
  it('rejects NoSQL operator payloads and missing fields at login', async () => {
    assert.equal((await a.post('/api/auth/login', { email: { $gt: '' }, password: { $gt: '' } })).status, 400);
    assert.equal((await a.post('/api/auth/login', {})).status, 400);
  });
  it('refuses login for deactivated accounts', async () => {
    const u = await mkUser('consumer', { active: false, email: 'off@t.test', password: 'Secret123' });
    assert.equal((await a.post('/api/auth/login', { email: 'off@t.test', password: 'Secret123' })).status, 403);
    assert.equal((await a.get('/api/auth/me', u.token)).status, 401);
  });

  it('rejects missing, malformed, wrongly-signed, expired, alg=none and orphaned JWTs', async () => {
    const u = await mkUser('consumer');
    assert.equal((await a.get('/api/auth/me')).status, 401);
    assert.equal((await a.get('/api/auth/me', 'garbage.token.here')).status, 401);
    assert.equal((await a.get('/api/auth/me', jwt.sign({ id: String(u.user._id) }, 'some-other-secret-that-is-long-enough-123456'))).status, 401);
    const expired = jwt.sign({ id: String(u.user._id) }, process.env.JWT_SECRET, { expiresIn: -10 });
    assert.equal((await a.get('/api/auth/me', expired)).status, 401);
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ id: String(u.user._id) })).toString('base64url')}.`;
    assert.equal((await a.get('/api/auth/me', none)).status, 401);
    const ghost = jwt.sign({ id: '64b000000000000000000001' }, process.env.JWT_SECRET);
    assert.equal((await a.get('/api/auth/me', ghost)).status, 401);
    assert.equal((await a.get('/api/auth/me', u.token)).status, 200);
  });

  it('profile update cannot change role, email, active or restaurant', async () => {
    const u = await mkUser('consumer');
    const r = await a.patch('/api/auth/profile', { name: 'New Name', phone: '+91 98765 43210', role: 'admin', email: 'x@x.test', active: false }, u.token);
    assert.equal(r.status, 200); assert.equal(r.body.user.name, 'New Name');
    const fresh = await User.findById(u.user._id);
    assert.equal(fresh.role, 'consumer'); assert.equal(fresh.active, true); assert.notEqual(fresh.email, 'x@x.test');
    assert.equal((await a.patch('/api/auth/profile', { phone: 'abc' }, u.token)).status, 400);
  });

  it('changes password: wrong current rejected, old password stops working, older tokens revoked', async () => {
    const u = await mkUser('consumer', { email: 'cp@t.test' });
    assert.equal((await a.post('/api/auth/change-password', { currentPassword: 'nope', newPassword: 'NewPass123' }, u.token)).status, 400);
    assert.equal((await a.post('/api/auth/change-password', { currentPassword: u.password, newPassword: 'weak' }, u.token)).status, 400);
    await sleep(1100);
    const ok = await a.post('/api/auth/change-password', { currentPassword: u.password, newPassword: 'NewPass123' }, u.token);
    assert.equal(ok.status, 200);
    assert.equal((await a.post('/api/auth/login', { email: 'cp@t.test', password: u.password })).status, 401);
    assert.equal((await a.post('/api/auth/login', { email: 'cp@t.test', password: 'NewPass123' })).status, 200);
    assert.equal((await a.get('/api/auth/me', u.token)).status, 401);
    assert.equal((await a.get('/api/auth/me', ok.body.token)).status, 200);
  });

  describe('forgot / reset password', () => {
    const tokenFromMail = () => outbox.at(-1).text.match(/token=([a-f0-9]{64})/)[1];
    it('returns an identical generic response for known and unknown emails, and only mails real accounts', async () => {
      await mkUser('consumer', { email: 'fp@t.test' });
      outbox.length = 0;
      const known = await a.post('/api/auth/forgot-password', { email: 'FP@t.test' });
      const unknown = await a.post('/api/auth/forgot-password', { email: 'ghost@t.test' });
      assert.equal(known.status, 200); assert.deepEqual(known.body, unknown.body);
      assert.equal(outbox.length, 1); assert.equal(outbox[0].to, 'fp@t.test');
      assert.equal(JSON.stringify(known.body).includes('token'), false); // never exposed over HTTP
      assert.equal((await a.post('/api/auth/forgot-password', {})).status, 400);
    });
    it('stores only a hash of the token, with a 30 minute expiry', async () => {
      outbox.length = 0; await a.post('/api/auth/forgot-password', { email: 'fp@t.test' });
      const raw = tokenFromMail();
      const u = await User.findOne({ email: 'fp@t.test' }).select('+resetTokenHash +resetTokenExpires');
      assert.notEqual(u.resetTokenHash, raw); assert.equal(u.resetTokenHash.length, 64);
      const mins = (u.resetTokenExpires - Date.now()) / 60000; assert.ok(mins > 28 && mins <= 30);
    });
    it('resets the password once; the token cannot be reused; weak passwords do not consume it', async () => {
      outbox.length = 0; await a.post('/api/auth/forgot-password', { email: 'fp@t.test' });
      const raw = tokenFromMail();
      assert.equal((await a.post('/api/auth/reset-password', { token: raw, password: 'weak' })).status, 400);
      assert.equal((await a.post('/api/auth/reset-password', { token: raw, password: 'Brand4New9' })).status, 200);
      assert.equal((await a.post('/api/auth/reset-password', { token: raw, password: 'Another4New9' })).status, 400);
      assert.equal((await a.post('/api/auth/login', { email: 'fp@t.test', password: 'Brand4New9' })).status, 200);
      assert.equal((await a.post('/api/auth/login', { email: 'fp@t.test', password: 'Passw0rd!x' })).status, 401);
    });
    it('rejects expired, unknown and malformed tokens', async () => {
      outbox.length = 0; await a.post('/api/auth/forgot-password', { email: 'fp@t.test' });
      const raw = tokenFromMail();
      await User.updateOne({ email: 'fp@t.test' }, { resetTokenExpires: new Date(Date.now() - 1000) });
      assert.equal((await a.post('/api/auth/reset-password', { token: raw, password: 'Brand4New9' })).status, 400);
      assert.equal((await a.post('/api/auth/reset-password', { token: 'f'.repeat(64), password: 'Brand4New9' })).status, 400);
      assert.equal((await a.post('/api/auth/reset-password', { token: { $ne: '' }, password: 'Brand4New9' })).status, 400);
    });
  });
});
