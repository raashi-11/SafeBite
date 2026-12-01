import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateEnv, getJwtSecret } from '../config/env.js';

const good = { JWT_SECRET: 'a'.repeat(20) + 'Zx9'.repeat(8), MONGODB_URI: 'mongodb://127.0.0.1/x' };
describe('environment validation', () => {
  it('accepts a strong secret and a Mongo URI', () => { assert.deepEqual(validateEnv(good), []); });
  it('rejects missing JWT_SECRET (no insecure fallback)', () => {
    const saved = process.env.JWT_SECRET; delete process.env.JWT_SECRET;
    try { assert.throws(() => getJwtSecret(), /JWT_SECRET/); assert.ok(validateEnv({ MONGODB_URI: 'x' }).some((e) => /JWT_SECRET/.test(e))); } finally { process.env.JWT_SECRET = saved; }
  });
  it('rejects short and placeholder secrets', () => {
    const saved = process.env.JWT_SECRET;
    try {
      process.env.JWT_SECRET = 'short'; assert.throws(() => getJwtSecret());
      process.env.JWT_SECRET = 'replace_with_a_long_random_secret_value_123456'; assert.throws(() => getJwtSecret());
      process.env.JWT_SECRET = 'dev_only_change_me_dev_only_change_me_xxxx'; assert.throws(() => getJwtSecret());
    } finally { process.env.JWT_SECRET = saved; }
  });
  it('requires MONGODB_URI', () => { assert.ok(validateEnv({ JWT_SECRET: good.JWT_SECRET }).some((e) => /MONGODB_URI/.test(e))); });
  it('flags partial Cloudinary and SMTP configuration', () => {
    assert.ok(validateEnv({ ...good, CLOUDINARY_CLOUD_NAME: 'x' }).some((e) => /Cloudinary/.test(e)));
    assert.ok(validateEnv({ ...good, SMTP_HOST: 'smtp.x.com' }).some((e) => /SMTP_FROM/.test(e)));
    assert.deepEqual(validateEnv({ ...good, CLOUDINARY_CLOUD_NAME: 'a', CLOUDINARY_API_KEY: 'b', CLOUDINARY_API_SECRET: 'c' }), []);
  });
});
