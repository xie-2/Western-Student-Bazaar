// Sign in with a university email and a one-time code.
// 1. POST /request-code: the server emails a 6-digit code to the address.
// 2. POST /verify: the student types the code back; that proves they own the
//    address, and the session cookie remembers who they are from then on.
// The other routes take "who you are" from req.session.email, never from the
// request body, so nobody can act as another student by typing their email.
const express = require('express');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const pool = require('../db');
const v = require('./validate');

const router = express.Router();

// Which email domains may sign in (comma-separated in .env). Default: Western only.
const ALLOWED_DOMAINS = (process.env.ALLOWED_EMAIL_DOMAINS || 'uwo.ca')
  .split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);

const CODE_TTL_MS = 10 * 60 * 1000;   // a code works for 10 minutes
const RESEND_MS = 60 * 1000;          // at most one code per minute per address
const MAX_TRIES = 5;                  // wrong guesses before the code is thrown away

// email -> { hash, expires, tries, sentAt }. Kept in memory: codes are short-lived,
// so losing them on a server restart only means asking for a new one.
const codes = new Map();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Without SMTP settings the code is printed in the server terminal instead
// (useful for the demo, where the sample students' inboxes are not real).
const mailer = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    })
  : null;

async function activeStudent(email) {
  const [[s]] = await pool.query(
    `SELECT UniversityEmail, CONCAT(FirstName, ' ', LastName) AS Name, AccountStatus
       FROM Student WHERE UniversityEmail = ?`, [email]);
  return s;
}

// POST /api/auth/request-code  { email }
router.post('/request-code', async (req, res, next) => {
  try {
    const email = v.requireEmail((req.body || {}).email);
    const domain = email.split('@')[1];
    if (!ALLOWED_DOMAINS.includes(domain)) {
      throw v.httpError(400, `Sign in with your university email (${ALLOWED_DOMAINS.map((d) => '@' + d).join(', ')}).`);
    }
    const s = await activeStudent(email);
    if (!s) throw v.httpError(404, 'No student account uses that email.');
    if (s.AccountStatus !== 'Active') throw v.httpError(403, `This account is ${s.AccountStatus.toLowerCase()} and cannot sign in.`);

    const prev = codes.get(email);
    if (prev && Date.now() - prev.sentAt < RESEND_MS) {
      const wait = Math.ceil((RESEND_MS - (Date.now() - prev.sentAt)) / 1000);
      throw v.httpError(429, `A code was just sent. Wait ${wait} seconds before asking for another.`);
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    codes.set(email, { hash: sha256(code), expires: Date.now() + CODE_TTL_MS, tries: 0, sentAt: Date.now() });

    if (mailer) {
      try {
        await mailer.sendMail({
          from: process.env.MAIL_FROM || process.env.SMTP_USER,
          to: email,
          subject: `Your Western Student Bazaar sign-in code: ${code}`,
          text: `Hi ${s.Name},\n\nYour sign-in code is ${code}. It expires in 10 minutes.\n\n` +
                'If you did not try to sign in, you can ignore this email.'
        });
      } catch (err) {
        codes.delete(email);
        console.error('Could not send the sign-in email:', err.message);
        throw v.httpError(502, 'Could not send the email. Check the SMTP settings in .env.');
      }
    } else {
      console.log(`[sign-in] code for ${email}: ${code}  (set SMTP_HOST in .env to email it instead)`);
    }
    res.json({ message: `We sent a 6-digit code to ${email}.`, emailed: Boolean(mailer) });
  } catch (err) { next(err); }
});

// POST /api/auth/verify  { email, code }
router.post('/verify', async (req, res, next) => {
  try {
    const b = req.body || {};
    const email = v.requireEmail(b.email);
    const code = String(b.code || '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) throw v.httpError(400, 'Enter the 6-digit code from the email.');

    const entry = codes.get(email);
    if (!entry || entry.expires < Date.now()) {
      codes.delete(email);
      throw v.httpError(400, 'This code has expired or was already used. Ask for a new one.');
    }
    const ok = crypto.timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(entry.hash));
    if (!ok) {
      entry.tries += 1;
      if (entry.tries >= MAX_TRIES) {
        codes.delete(email);
        throw v.httpError(429, 'Too many wrong codes. Ask for a new one.');
      }
      throw v.httpError(400, `Wrong code. ${MAX_TRIES - entry.tries} tries left.`);
    }
    codes.delete(email);

    const s = await activeStudent(email);
    if (!s || s.AccountStatus !== 'Active') throw v.httpError(403, 'This account cannot sign in.');

    // New session id on sign-in, so an old cookie cannot be reused (session fixation)
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.email = email;
      res.json({ email, name: s.Name });
    });
  } catch (err) { next(err); }
});

// GET /api/auth/me  - who is signed in (null if nobody)
router.get('/me', async (req, res, next) => {
  try {
    if (!req.session.email) return res.json({ email: null });
    const s = await activeStudent(req.session.email);
    if (!s || s.AccountStatus !== 'Active') {
      return req.session.destroy(() => res.json({ email: null }));
    }
    res.json({ email: req.session.email, name: s.Name });
  } catch (err) { next(err); }
});

// POST /api/auth/logout
router.post('/logout', (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('bazaar.sid');
    res.json({ ok: true });
  });
});

// Middleware for routes that need a signed-in student
function requireLogin(req, res, next) {
  if (req.session && req.session.email) return next();
  next(v.httpError(401, 'Please sign in with your university email first.'));
}

module.exports = router;
module.exports.requireLogin = requireLogin;
