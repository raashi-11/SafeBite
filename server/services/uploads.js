import { v2 as cloudinary } from 'cloudinary';
import crypto from 'node:crypto';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HttpError } from '../utils/http.js';

const cfg = () => ({ cloud: process.env.CLOUDINARY_CLOUD_NAME, key: process.env.CLOUDINARY_API_KEY, secret: process.env.CLOUDINARY_API_SECRET });
export const cloudinaryConfigured = () => { const c = cfg(); return !!(c.cloud && c.key && c.secret); };
export const localUploadDir = () => path.resolve(process.env.UPLOAD_DIR || fileURLToPath(new URL('../storage/uploads', import.meta.url)));
export const uploadsConfigured = () => cloudinaryConfigured() || process.env.NODE_ENV !== 'production' || process.env.ALLOW_LOCAL_UPLOADS === 'true';
export const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_BYTES = 5 * 1024 * 1024;

export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export function isTrustedImageUrl(u) {
  if (!cloudinaryConfigured() || typeof u !== 'string' || u.length > 500) return false;
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && x.hostname === 'res.cloudinary.com' && x.pathname.startsWith(`/${cfg().cloud}/`);
  } catch { return false; }
}

function cloudOptions() {
  const { cloud, key, secret } = cfg();
  return { cloud_name: cloud, api_key: key, api_secret: secret, secure: true, type: 'authenticated' };
}

async function cloudinaryUpload(file, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ ...cloudOptions(), folder }, (error, result) => {
      if (error) return reject(new HttpError(502, 'Image storage rejected the upload'));
      resolve({ publicId: result.public_id, format: result.format });
    });
    stream.end(file.buffer);
  });
}

export async function cloudBytes(file) {
  const url = cloudinary.url(file.publicId, { ...cloudOptions(), sign_url: true, format: file.format });
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new HttpError(502, 'Evidence storage is unavailable');
  return Buffer.from(await response.arrayBuffer());
}

async function storageUpload(file, folder) {
  if (cloudinaryConfigured()) return cloudinaryUpload(file, folder);
  if (!uploadsConfigured()) throw new HttpError(503, 'Configure Cloudinary or persistent local upload storage');
  const filename = `${crypto.randomUUID()}.${{ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file.mimetype]}`;
  await mkdir(localUploadDir(), { recursive: true });
  await writeFile(path.join(localUploadDir(), filename), file.buffer, { flag: 'wx', mode: 0o600 });
  return { filename };
}
let uploader = storageUpload;
export const setUploader = (fn) => { uploader = fn || storageUpload; }; // test hook
export const uploadImage = (file, folder) => uploader(file, folder);
