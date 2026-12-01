// Environment validation. The server refuses to start with missing/insecure configuration.
const WEAK = /(replace_with|dev_only|changeme|change_me|your_secret|example|password|secret_here)/i;

export function getJwtSecret(env = process.env) {
  const s = env.JWT_SECRET || '';
  if (s.length < 32 || WEAK.test(s)) {
    throw new Error('JWT_SECRET is missing or insecure (need 32+ random characters; do not use the .env.example placeholder).');
  }
  return s;
}

export const isProd = () => process.env.NODE_ENV === 'production';
export const bcryptRounds = () => Math.min(14, Math.max(4, parseInt(process.env.BCRYPT_ROUNDS || '12', 10) || 12));
export const clientUrls = () => (process.env.CLIENT_URL || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean);

export function validateEnv(env = process.env) {
  const errors = [];
  try { getJwtSecret(env); } catch (e) { errors.push(e.message); }
  if (!env.MONGODB_URI) errors.push('MONGODB_URI is required.');
  if (isProd() && !env.CLIENT_URL) errors.push('CLIENT_URL is required in production.');
  const cl = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'].filter((k) => env[k]);
  if (cl.length && cl.length < 3) errors.push('Cloudinary is partially configured: set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET together.');
  if (env.SMTP_HOST && (!env.SMTP_FROM)) errors.push('SMTP_HOST is set but SMTP_FROM is missing.');
  return errors;
}
