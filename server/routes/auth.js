import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { User, Restaurant } from '../models/index.js';
import { protect, signToken } from '../middleware/auth.js';
import { bcryptRounds, clientUrls, isProd } from '../config/env.js';
import { asyncHandler, bad, HttpError } from '../utils/http.js';
import * as v from '../utils/validate.js';
import { sendMail } from '../services/mailer.js';
import { logActivity } from '../services/notify.js';

const r = Router();
const skip = () => process.env.NODE_ENV === 'test';
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 100, skip, standardHeaders: true, legacyHeaders: false });
const resetLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, skip, standardHeaders: true, legacyHeaders: false });
r.use(authLimiter);

const shape = (u) => ({ id: u._id, name: u.name, email: u.email, phone: u.phone, role: u.role, restaurant: u.restaurant?._id || u.restaurant, zone: u.zone, officerCode: u.officerCode });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-1', 4);

r.post('/register', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const role = b.role === undefined ? 'consumer' : b.role;
  if (!['consumer', 'restaurant'].includes(role)) throw bad('Only consumer and restaurant accounts can self-register');
  const name = v.text(b.name, { label: 'Name', min: 2, max: 100, required: true });
  const emailAddr = v.email(b.email);
  const pw = v.password(b.password);
  const phone = v.phone(b.phone);
  let restaurantData;
  if (role === 'restaurant') {
    const rn = v.text(b.restaurantName, { label: 'Restaurant name', min: 2, max: 120, required: true });
    if (typeof b.restaurantPrefix !== 'string' || !/^[A-Za-z]{3}$/.test(b.restaurantPrefix)) throw bad('Restaurant prefix must be exactly three letters');
    const prefix = b.restaurantPrefix.toUpperCase();
    if (await Restaurant.exists({ prefix })) throw new HttpError(409, 'Restaurant prefix already in use');
    restaurantData = { name: rn, prefix, address: v.text(b.restaurantAddress, { label: 'Address', max: 250 }), city: v.text(b.restaurantCity, { label: 'City', max: 100 }), contactEmail: emailAddr, phone };
  }
  if (await User.exists({ email: emailAddr })) throw new HttpError(409, 'Email already registered');
  const hash = await bcrypt.hash(pw, bcryptRounds());
  let user = null, rest = null;
  try {
    user = await User.create({ name, email: emailAddr, password: hash, phone, role });
    if (restaurantData) {
      rest = await Restaurant.create({ ...restaurantData, owner: user._id });
      user.restaurant = rest._id;
      await user.save();
    }
  } catch (e) { // safe rollback: never leave an orphan user or restaurant behind
    if (rest) await Restaurant.deleteOne({ _id: rest._id }).catch(() => {});
    if (user) await User.deleteOne({ _id: user._id }).catch(() => {});
    throw e;
  }
  await logActivity(user, 'registered', 'User', user._id, role);
  res.status(201).json({ token: signToken(user), user: shape(user) });
}));

r.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string') throw bad('Email and password are required');
  const u = await User.findOne({ email: email.trim().toLowerCase() }).select('+password');
  const ok = await bcrypt.compare(password, u?.password || DUMMY_HASH);
  if (!u || !ok) return res.status(401).json({ message: 'Invalid email or password' });
  if (!u.active) return res.status(403).json({ message: 'This account has been deactivated' });
  res.json({ token: signToken(u), user: shape(u) });
}));

r.get('/me', protect, asyncHandler(async (req, res) => {
  const u = await User.findById(req.user._id).populate('restaurant', 'name prefix active');
  res.json({ user: u });
}));

r.patch('/profile', protect, asyncHandler(async (req, res) => {
  const b = req.body || {}; // whitelist: role/email/active/etc. can never be changed here
  if (b.name !== undefined) req.user.name = v.text(b.name, { label: 'Name', min: 2, max: 100, required: true });
  if (b.phone !== undefined) req.user.phone = v.phone(b.phone);
  await req.user.save();
  res.json({ user: req.user });
}));

r.post('/change-password', protect, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const u = await User.findById(req.user._id).select('+password');
  if (typeof currentPassword !== 'string' || !(await bcrypt.compare(currentPassword, u.password))) throw bad('Current password is incorrect');
  u.password = await bcrypt.hash(v.password(newPassword, 'New password'), bcryptRounds());
  u.passwordChangedAt = new Date();
  await u.save();
  res.json({ message: 'Password updated. Please sign in again on other devices.', token: signToken(u) });
}));

r.post('/forgot-password', resetLimiter, asyncHandler(async (req, res) => {
  const generic = { message: 'If an account exists for that email, a reset link has been sent.' };
  if (typeof req.body?.email !== 'string') throw bad('Email is required');
  const u = await User.findOne({ email: req.body.email.trim().toLowerCase(), active: true });
  if (u) {
    const raw = crypto.randomBytes(32).toString('hex');
    u.resetTokenHash = sha(raw);
    u.resetTokenExpires = new Date(Date.now() + 30 * 60 * 1000);
    await u.save();
    const link = `${clientUrls()[0]}/reset-password?token=${raw}`;
    try {
      await sendMail({ to: u.email, subject: 'Reset your SafeBite password', text: `Hello ${u.name},\n\nUse this link within 30 minutes to reset your password:\n${link}\n\nIf you did not request this, ignore this email.` });
    } catch (e) { console.error('[mail] failed to send reset email:', e.message); }
  }
  res.json(generic); // identical response whether or not the account exists
}));

r.post('/reset-password', resetLimiter, asyncHandler(async (req, res) => {
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw bad('Reset link is invalid or has expired');
  const pw = v.password(password, 'New password');
  const u = await User.findOne({ resetTokenHash: sha(token), resetTokenExpires: { $gt: new Date() } }).select('+resetTokenHash +resetTokenExpires +password');
  if (!u) throw bad('Reset link is invalid or has expired');
  u.password = await bcrypt.hash(pw, bcryptRounds());
  u.passwordChangedAt = new Date();
  u.resetTokenHash = undefined; u.resetTokenExpires = undefined; // single use
  await u.save();
  await logActivity(u, 'password_reset', 'User', u._id);
  res.json({ message: 'Password reset successfully. You can now sign in.' });
}));

export default r;
