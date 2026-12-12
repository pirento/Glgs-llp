// Email through any SMTP service (Gmail app password, Brevo, Zoho, SES…): SMTP_URL + MAIL_FROM in .env.
// Tests never send: the mail is kept in `sent` so a test can read the link.
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

export const sent = [];
let tx;
// Reset links need the app's own address, never one taken from the request (Host header can be faked).
export const mailOn = () => env.isTest || !!(env.smtpUrl && env.appUrl);

export async function sendMail({ to, subject, text }) {
  if (env.isTest) return void sent.push({ to, subject, text });
  if (!mailOn()) throw new Error('Email band hai: .env mein SMTP_URL aur APP_URL daalo');
  tx ||= nodemailer.createTransport(env.smtpUrl);
  await tx.sendMail({ from: env.mailFrom || env.adminEmail, to, subject, text });
}
