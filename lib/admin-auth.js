#!/usr/bin/env node
'use strict';
/*
 * Authentification serveur de l'espace /admin.
 *
 * - Identifiants (email + mot de passe haché scrypt avec sel aléatoire) dans
 *   data/admin/credentials.json (ignoré par Git, jamais servi publiquement).
 * - Session en mémoire, cookie HttpOnly / SameSite=Lax / Secure si HTTPS.
 * - Limitation des tentatives de connexion par IP + email.
 * - Vérification d'origine + en-tête propre pour les requêtes d'écriture (CSRF).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const CRED_FILE = path.join(ROOT, 'data', 'admin', 'credentials.json');
const LEGACY_PWD_FILE = path.join(ROOT, 'data', 'admin', 'admin-password.txt');
const COOKIE = 'aswek_admin_session';
const SESSION_TTL = 8 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

const SESSIONS = new Map();
const FAILS = new Map();

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}
function initCredentials() {
  try {
    const j = JSON.parse(fs.readFileSync(CRED_FILE, 'utf8'));
    if (j && j.email && j.salt && j.hash) return { email: j.email, source: 'credentials.json' };
  } catch (e) {}

  const email = String(process.env.ASWEK_ADMIN_EMAIL || 'admin@aswek.net').trim().toLowerCase();
  let password = process.env.ASWEK_ADMIN_PASSWORD || '';
  let source = 'ASWEK_ADMIN_PASSWORD';
  if (!password) {
    try {
      password = fs.readFileSync(LEGACY_PWD_FILE, 'utf8').trim();
      source = 'data/admin/admin-password.txt';
    } catch (e) {}
  }
  let generated = false;
  if (!password) {
    password = crypto.randomBytes(15).toString('base64url');
    source = 'généré (premier démarrage)';
    generated = true;
  }
  const salt = crypto.randomBytes(32).toString('hex');
  const data = {
    email,
    salt,
    hash: hashPassword(password, salt),
    createdAt: new Date().toISOString()
  };
  fs.mkdirSync(path.dirname(CRED_FILE), { recursive: true });
  fs.writeFileSync(CRED_FILE, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  if (generated) {
    const out = path.join(ROOT, 'data', 'admin', 'admin-credentials.txt');
    fs.writeFileSync(out, `Email : ${email}\nMot de passe : ${password}\n`, { mode: 0o600 });
    console.log(`ADMIN CRÉÉ — email : ${email} | mot de passe : ${password}`);
    console.log(`(enregistré localement dans data/admin/admin-credentials.txt, ignoré par Git)`);
  } else {
    console.log(`Admin initialisé depuis ${source} — email : ${email}`);
  }
  return { email, source };
}
function verifyCredentials(email, password) {
  let data;
  try { data = JSON.parse(fs.readFileSync(CRED_FILE, 'utf8')); } catch (e) { return false; }
  const givenEmail = String(email || '').trim().toLowerCase();
  const givenHash = Buffer.from(hashPassword(String(password || ''), data.salt), 'hex');
  const expectedHash = Buffer.from(String(data.hash || ''), 'hex');
  const emailA = crypto.createHash('sha256').update(givenEmail).digest();
  const emailB = crypto.createHash('sha256').update(String(data.email || '').toLowerCase()).digest();
  const emailOk = crypto.timingSafeEqual(emailA, emailB);
  const pwdOk = givenHash.length === expectedHash.length && crypto.timingSafeEqual(givenHash, expectedHash);
  return emailOk && pwdOk;
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch (e) {}
    }
  }
  return out;
}
function isHttps(req) {
  return !!(req.socket && req.socket.encrypted) ||
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}
function sessionCookie(req, token, maxAge) {
  const flags = [
    `${COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ];
  if (isHttps(req)) flags.push('Secure');
  return flags.join('; ');
}
function createSession() {
  const token = crypto.randomBytes(32).toString('base64url');
  SESSIONS.set(token, { exp: Date.now() + SESSION_TTL });
  return token;
}
function getSession(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const s = SESSIONS.get(token);
  if (!s || s.exp < Date.now()) { SESSIONS.delete(token); return null; }
  s.exp = Date.now() + SESSION_TTL;
  return token;
}
function destroySession(req) {
  const token = parseCookies(req)[COOKIE];
  if (token) SESSIONS.delete(token);
}
function purgeExpired() {
  const now = Date.now();
  for (const [k, v] of SESSIONS) if (v.exp < now) SESSIONS.delete(k);
  for (const [k, v] of FAILS) if (v.until < now) FAILS.delete(k);
}
function rateKey(req, email) {
  const ip = req.socket.remoteAddress || 'unknown';
  return ip + '|' + String(email || '').trim().toLowerCase();
}
function isLocked(req, email) {
  const f = FAILS.get(rateKey(req, email));
  return !!(f && f.until > Date.now());
}
function recordFailure(req, email) {
  const key = rateKey(req, email);
  const f = FAILS.get(key) || { n: 0, until: 0 };
  f.n++;
  if (f.n >= MAX_FAILS) f.until = Date.now() + LOCK_MS;
  FAILS.set(key, f);
  return { attempts: f.n, locked: f.until > Date.now(), retryAfterSec: Math.ceil((f.until - Date.now()) / 1000) };
}
function clearFailures(req, email) { FAILS.delete(rateKey(req, email)); }
function isWriteAllowed(req) {
  if (req.headers['x-admin-request'] !== '1') return false;
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers.host || '';
    try {
      const u = new URL(origin);
      if (u.host !== host) return false;
    } catch (e) { return false; }
  }
  return true;
}

module.exports = {
  COOKIE, SESSION_TTL, initCredentials, verifyCredentials,
  sessionCookie, createSession, getSession, destroySession,
  purgeExpired, isLocked, recordFailure, clearFailures, isWriteAllowed
};
