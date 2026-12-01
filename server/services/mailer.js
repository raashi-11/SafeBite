import nodemailer from 'nodemailer';
import { isProd } from '../config/env.js';

export const outbox = []; // only populated when NODE_ENV === 'test'
let transport = null;
const smtpConfigured = () => !!process.env.SMTP_HOST;

export async function sendMail({ to, subject, text }) {
  if (process.env.NODE_ENV === 'test') { outbox.push({ to, subject, text }); return { delivered: false, mode: 'test' }; }
  if (smtpConfigured()) {
    transport ??= nodemailer.createTransport({
      host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    await transport.sendMail({ from: process.env.SMTP_FROM, to, subject, text });
    return { delivered: true, mode: 'smtp' };
  }
  if (!isProd()) {
    // Development only: SMTP not configured, so the message is printed to the SERVER console (never returned over HTTP).
    console.log(`\n[DEV MAIL - SMTP not configured]\nTo: ${to}\nSubject: ${subject}\n${text}\n`);
    return { delivered: false, mode: 'console' };
  }
  console.warn('[mail] SMTP is not configured in production; email was not sent.');
  return { delivered: false, mode: 'none' };
}
