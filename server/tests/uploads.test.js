import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { probe, setup, teardown, api, mkUser, mkRestaurant, body } from './helpers.js';
import request from 'supertest';
import { createApp } from '../app.js';
import { setUploader, isTrustedImageUrl, sniffImage, uploadsConfigured } from '../services/uploads.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const setCloud = (on) => { for (const [k, v] of [['CLOUDINARY_CLOUD_NAME', 'democloud'], ['CLOUDINARY_API_KEY', 'k'], ['CLOUDINARY_API_SECRET', 's']]) process.env[k] = on ? v : ''; };

describe('image upload helpers (no database needed)', () => {
  it('detects real image signatures regardless of the claimed type', () => {
    assert.equal(sniffImage(PNG), 'image/png'); assert.equal(sniffImage(JPG), 'image/jpeg');
    assert.equal(sniffImage(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)])), 'image/webp');
    assert.equal(sniffImage(Buffer.from('<?php echo 1; ?> not an image at all')), null); assert.equal(sniffImage(Buffer.alloc(3)), null);
  });
  it('only trusts HTTPS Cloudinary URLs for the configured cloud, and nothing when unconfigured', () => {
    setCloud(false); assert.equal(uploadsConfigured(), true); assert.equal(isTrustedImageUrl('https://res.cloudinary.com/democloud/image/upload/a.png'), false);
    setCloud(true); assert.equal(uploadsConfigured(), true);
    assert.equal(isTrustedImageUrl('https://res.cloudinary.com/democloud/image/upload/a.png'), true);
    for (const u of ['http://res.cloudinary.com/democloud/a.png', 'https://res.cloudinary.com/othercloud/a.png', 'https://evil.test/democloud/a.png', 'javascript:alert(1)', 'not a url', 42, null]) assert.equal(isTrustedImageUrl(u), false, String(u));
    setCloud(false);
  });
});

const up = await probe('uploads');
describe('image upload endpoints and trusted image URLs', { skip: up ? false : 'MongoDB not available' }, () => {
  let a, app, c, off, admin, abc, bk;
  before(async () => {
    app = await setup('uploads'); a = api(app);
    c = await mkUser('consumer'); off = await mkUser('officer', { zone: 'Zone 1', officerCode: 'O1' }); admin = await mkUser('admin'); abc = await mkRestaurant('ABC');
  });
  after(async () => { setCloud(false); setUploader(null); await teardown(); });
  const post = (t, purpose, files, type = 'image/png') => { let r = request(app).post(`/api/uploads?purpose=${purpose}`).set('Authorization', `Bearer ${t}`); for (const f of files) r = r.attach('files', f, { filename: 'p.png', contentType: type }); return r; };

  it('stores local evidence and enforces read access before and after attachment', async () => {
    setCloud(false);
    assert.equal((await a.get('/api/uploads/status', c.token)).body.enabled, true);
    const upload = await post(c.token, 'complaint', [PNG]);
    assert.equal(upload.status, 201);
    const url = upload.body.files[0].url;
    assert.deepEqual((await a.get(url, c.token)).body, PNG);
    assert.equal((await a.get(url, abc.owner.token)).status, 403);
    const created = await a.post('/api/complaints', body(abc.restaurant, { images: [url] }), c.token);
    assert.equal(created.status, 201);
    assert.deepEqual((await a.get(url, abc.owner.token)).body, PNG);
    assert.equal((await a.get(url, off.token)).status, 403);
  });
  describe('when configured', () => {
    before(() => { setCloud(true); setUploader(async (f, folder) => ({ url: `https://res.cloudinary.com/democloud/image/upload/${folder.replace('/', '_')}_${crypto.randomUUID()}.png`, publicId: `${folder}/x` })); });
    it('uploads valid images for the right role/purpose and returns hosted URLs', async () => {
      const r = await post(c.token, 'complaint', [PNG, JPG].map((b, i) => b), 'image/png');
      assert.equal(r.status, 400, 'JPEG bytes labelled as PNG are rejected');
      const ok = await post(c.token, 'complaint', [PNG]); assert.equal(ok.status, 201); assert.match(ok.body.files[0].url, /^https:\/\/res\.cloudinary\.com\/democloud\//);
      const insp = await post(off.token, 'inspection', [PNG]); assert.equal(insp.status, 201); assert.match(insp.body.files[0].url, /safebite_inspection/);
    });
    it('enforces role-vs-purpose, auth, type, content, size, count and purpose validation', async () => {
      assert.equal((await post(c.token, 'inspection', [PNG])).status, 403); assert.equal((await post(off.token, 'complaint', [PNG])).status, 403);
      assert.equal((await post(abc.owner.token, 'corrective', [PNG])).status, 201);
      assert.equal((await request(app).post('/api/uploads?purpose=complaint').attach('files', PNG, { filename: 'p.png', contentType: 'image/png' })).status, 401);
      assert.equal((await post(c.token, 'nonsense', [PNG])).status, 400);
      assert.equal((await post(c.token, 'complaint', [Buffer.from('plain text pretending to be an image......')])).status, 400);
      assert.equal((await post(c.token, 'complaint', [PNG], 'application/pdf')).status, 400);
      assert.equal((await post(c.token, 'complaint', [Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)])])).status, 413);
      assert.equal((await post(c.token, 'complaint', Array(6).fill(PNG))).status, 400);
      assert.equal((await request(app).post('/api/uploads?purpose=complaint').set('Authorization', `Bearer ${c.token}`)).status, 400);
    });
    it('accepts uploaded URLs on complaints, inspections and responses, and rejects foreign URLs', async () => {
      const url = (await post(c.token, 'complaint', [PNG])).body.files[0].url;
      const ok = await a.post('/api/complaints', body(abc.restaurant, { images: [url] }), c.token); assert.equal(ok.status, 201); assert.deepEqual(ok.body.complaint.images, [url]);
      for (const bad of ['https://evil.test/x.png', 'http://res.cloudinary.com/democloud/x.png', 'https://res.cloudinary.com/other/x.png']) assert.equal((await a.post('/api/complaints', body(abc.restaurant, { images: [bad] }), c.token)).status, 400, bad);
      assert.equal((await a.post('/api/complaints', body(abc.restaurant, { images: Array(6).fill(url) }), c.token)).status, 400);
      const id = ok.body.complaint._id;
      assert.equal((await a.patch(`/api/complaints/${id}/response`, { response: 'Cleaned the area', evidence: ['https://evil.test/x.png'] }, abc.owner.token)).status, 400);
      assert.equal((await a.patch(`/api/complaints/${id}/response`, { response: 'Cleaned the area', evidence: [url] }, abc.owner.token)).status, 400);
      const corrective = (await post(abc.owner.token, 'corrective', [PNG])).body.files[0].url;
      assert.equal((await a.patch(`/api/complaints/${id}/response`, { response: 'Cleaned the area', evidence: [corrective] }, abc.owner.token)).status, 200);
      assert.equal((await a.post(`/api/complaints/${id}/inspections`, { findings: 'Visited and photographed premises', evidence: ['https://evil.test/x.png'] }, admin.token)).status, 400);
    });
  });
});
