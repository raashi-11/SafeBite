import mongoose from 'mongoose';
import { HttpError, bad } from './http.js';

export const isId = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) && mongoose.isValidObjectId(v);
export const reqId = (v, label = 'id') => { if (!isId(v)) throw bad(`Invalid ${label}`); return v; };

export function text(v, { label = 'Field', min = 0, max = 2000, required = false } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`${label} is required`); return undefined; }
  if (typeof v !== 'string') throw bad(`${label} must be text`);
  const t = v.trim();
  if (!t && required) throw bad(`${label} is required`);
  if (t.length < min) throw bad(`${label} must be at least ${min} characters`);
  if (t.length > max) throw bad(`${label} must be at most ${max} characters`);
  return t || undefined;
}
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
export function email(v) {
  if (typeof v !== 'string' || !EMAIL.test(v.trim()) || v.length > 254) throw bad('A valid email address is required');
  return v.trim().toLowerCase();
}
export function password(v, label = 'Password') {
  if (typeof v !== 'string' || v.length < 8 || v.length > 128 || !/[A-Za-z]/.test(v) || !/\d/.test(v)) {
    throw bad(`${label} must be 8-128 characters and include at least one letter and one number`);
  }
  return v;
}
export function phone(v) {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !/^[0-9+()\-\s]{7,20}$/.test(v.trim())) throw bad('Phone number is invalid');
  return v.trim();
}
export function oneOf(v, list, label = 'Value', { required = false } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`${label} is required`); return undefined; }
  if (typeof v !== 'string' || !list.includes(v)) throw bad(`${label} must be one of: ${list.join(', ')}`);
  return v;
}
export function int(v, { label = 'Value', min = 0, max = 1e6, def } = {}) {
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} must be a whole number between ${min} and ${max}`);
  return n;
}
export function bool(v) { if (v === undefined) return undefined; if (typeof v !== 'boolean') throw bad('Expected true or false'); return v; }
export function dateInput(v, label = 'Date') {
  if (v === undefined || v === '' || v === null) return undefined;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) throw bad(`${label} must be an ISO date (YYYY-MM-DD)`);
  const d = new Date(v.length === 10 ? `${v}T00:00:00.000Z` : v);
  const day = v.slice(0, 10), calendar = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(+d) || Number.isNaN(+calendar) || calendar.toISOString().slice(0, 10) !== day) throw bad(`${label} is invalid`);
  return d;
}
export function paging(q, { limit = 20, max = 100 } = {}) {
  const page = int(q.page, { label: 'page', min: 1, max: 100000, def: 1 });
  const lim = int(q.limit, { label: 'limit', min: 1, max, def: limit });
  return { page, limit: lim, skip: (page - 1) * lim };
}
export const pageResult = (items, total, { page, limit }) => ({ items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
export function sortSpec(q, allowed, def = { createdAt: -1 }) {
  if (q.sort === undefined) return def;
  if (typeof q.sort !== 'string' || !allowed.includes(q.sort)) throw bad(`sort must be one of: ${allowed.join(', ')}`);
  const dir = q.order === 'asc' ? 1 : -1;
  return q.sort === 'createdAt' ? { createdAt: dir } : { [q.sort]: dir, createdAt: 1 };
}
export { HttpError };
