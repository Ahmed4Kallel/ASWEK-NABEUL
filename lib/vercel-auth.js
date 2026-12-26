#!/usr/bin/env node
'use strict';
/*
 * Authentification serveur pour les fonctions Vercel (stateless + révocation GitHub).
 *
 * Identifiants fournis par les variables d'environnement Vercel (chiffrées) :
 *   ASWEK_ADMIN_EMAIL      — e-mail administrateur
 *   ASWEK_ADMIN_PASSWORD   — mot de passe (haché scrypt en mémoire, jamais stocké en clair
 *                            dans le dépôt ni exposé au navigateur)
 *
 * La session est un cookie signé HMAC-SHA256 (HttpOnly / SameSite=Lax / Secure),
 * lié à l'empreinte du mot de passe : changer le mot de passe révoque toutes
 * les sessions existantes. Les déconnexions et les compteurs d'échecs sont
 * persistés dans data/admin/state.json sur GitHub (clés hachées HMAC, aucune
 * donnée personnelle en clair dans le dépôt).
 */
const crypto = require('crypto');
const gh = require('./github-store');

const COOKIE = 'aswek_admin_session';
const SESSION_TTL = 8 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

let cached = null;
function config() {
  if (cached) return cached;
  const email = String(process.env.ASWEK_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ASWEK_ADMIN_PASSWORD || '');
  if (!email || !password) return null;
  const salt = crypto.randomBytes(32).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  const secret = crypto.scryptSync(password + '|' + email, 'aswek-admin-session-v1', 32, { N: 16384, r: 8, p: 1 });
  cached = { email, hash, salt, secret, version: crypto.createHash('sha256').update(hash).digest('hex').slice(0, 16) };
  return cached;
}
function isConfigured() {
  return !!config();
}
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}
function verifyCredentials(email, password) {
  const c = config();
  if (!c) return false;
  const givenEmail = String(email || '').trim().toLowerCase();
  const givenHash = Buffer.from(hashPassword(String(password || ''), c.salt), 'hex');
  const expectedHash = Buffer.from(c.hash, 'hex');
  const emailA = crypto.createHash('sha256').update(givenEmail).digest();
  const emailB = crypto.createHash('sha256').update(c.email).digest();
  return crypto.timingSafeEqual(emailA, emailB) &&
    givenHash.length === expectedHash.length && crypto.timingSafeEqual(givenHash, expectedHash);
}
function sign(data, secret) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}
function tokenId(token, c) {
  return crypto.createHmac('sha256', c.secret).update(token).digest('hex').slice(0, 24);
}
function createSession() {
  const c = config();
  if (!c) return '';
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_TTL, v: c.version })).toString('base64url');
  return payload + '.' + sign(payload, c.secret);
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
async function getSession(req) {
  const c = config();
  const token = parseCookies(req)[COOKIE] || '';
  if (!c) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = sign(parts[0], c.secret);
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!p || p.v !== c.version || Number(p.exp) < Date.now()) return null;
  const state = await gh.getState();
  if (state && state.revoked && state.revoked[tokenId(token, c)]) return null;
  return p;
}
async function destroySession(req) {
  const c = config();
  const token = parseCookies(req)[COOKIE] || '';
  if (!c || !token) return;
  const now = Date.now();
  const state = await gh.getState() || { keys: {}, revoked: {} };
  const revoked = {};
  for (const [k, exp] of Object.entries(state.revoked || {})) if (Number(exp) > now) revoked[k] = exp;
  const payload = token.split('.')[0];
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (p && Number(p.exp) > now) revoked[tokenId(token, c)] = Number(p.exp);
  } catch (e) {}
  try { await gh.saveState(Object.assign({}, state, { revoked })); }
  catch (e) { console.error('Session revocation failed:', e.message); }
}
function isHttps(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https' ||
    !!(req.socket && req.socket.encrypted);
}
function sessionCookie(req, token, maxAge) {
  const flags = [
    `${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`
  ];
  if (isHttps(req)) flags.push('Secure');
  return flags.join('; ');
}
function rateKey(req, email) {
  const c = config();
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    (req.socket && req.socket.remoteAddress) || 'unknown';
  const raw = ip + '|' + String(email || '').trim().toLowerCase();
  return crypto.createHmac('sha256', c ? c.secret : Buffer.from('aswek')).update(raw).digest('hex').slice(0, 24);
}
function cleanRate(data, now) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v && (Number(v.until) > now || Number(v.last) > now - LOCK_MS)) out[k] = v;
  }
  return out;
}
async function isLocked(req, email) {
  const state = await gh.getState();
  const f = state && state.keys && state.keys[rateKey(req, email)];
  return !!(f && Number(f.until) > Date.now());
}
async function recordFailure(req, email) {
  const now = Date.now();
  const state = await gh.getState() || { keys: {}, revoked: {} };
  const keys = cleanRate(state.keys, now);
  const key = rateKey(req, email);
  const f = keys[key] || { n: 0, until: 0 };
  f.n++;
  f.last = now;
  if (f.n >= MAX_FAILS) f.until = now + LOCK_MS;
  keys[key] = f;
  try { await gh.saveState(Object.assign({}, state, { keys })); }
  catch (e) { console.error('Rate limit write failed:', e.message); }
  return { attempts: f.n, locked: f.until > now, retryAfterSec: Math.ceil((f.until - now) / 1000) };
}
async function clearFailures(req, email) {
  const state = await gh.getState();
  if (!state || !state.keys) return;
  const key = rateKey(req, email);
  if (!state.keys[key]) return;
  delete state.keys[key];
  try { await gh.saveState(state); } catch (e) { console.error('Rate limit write failed:', e.message); }
}
function isWriteAllowed(req) {
  if (req.headers['x-admin-request'] !== '1') return false;
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] || req.headers.host || '';
    try {
      if (new URL(origin).host !== host) return false;
    } catch (e) { return false; }
  }
  return true;
}

module.exports = {
  COOKIE, SESSION_TTL, isConfigured, verifyCredentials,
  createSession, getSession, destroySession, sessionCookie,
  isLocked, recordFailure, clearFailures, isWriteAllowed
};
