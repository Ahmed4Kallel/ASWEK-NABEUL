#!/usr/bin/env node
'use strict';
/*
 * Persistance du catalogue ASWEK via l'API Contents GitHub (serverless Vercel).
 *
 * Le dépôt GitHub est la base de données : data/articles.json y est lu/écrit
 * pour chaque opération, et les images téléversées sont enregistrées dans
 * images/uploads/. Aucune écriture sur le système de fichiers éphémère.
 *
 * Variables d'environnement :
 *   GITHUB_TOKEN   (obligatoire pour les écritures ; scope Contents read/write)
 *   GITHUB_REPO    (défaut : Ahmed4Kallel/ASWEK-NABEUL)
 *   GITHUB_BRANCH  (défaut : main)
 *   GITHUB_API_URL (optionnel, pour tests locaux)
 */
const crypto = require('crypto');

const API = String(process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const REPO = String(process.env.GITHUB_REPO || 'Ahmed4Kallel/ASWEK-NABEUL');
const BRANCH = String(process.env.GITHUB_BRANCH || 'main');
const ARTICLES_PATH = 'data/articles.json';
const STATE_PATH = 'data/admin/state.json';

const cache = new Map(); // path -> { content, sha, exp }

function isConfigured() {
  return !!process.env.GITHUB_TOKEN;
}
function headers(extra) {
  return Object.assign({
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'ASWEK-Admin/1.0'
  }, process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}, extra || {});
}
function fileUrl(p) {
  return `${API}/repos/${REPO}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(BRANCH)}`;
}
async function getFile(p, opts) {
  const ttl = opts && opts.cacheTtlMs ? opts.cacheTtlMs : 0;
  const now = Date.now();
  const hit = cache.get(p);
  if (ttl > 0 && hit && hit.exp > now) return { content: hit.content, sha: hit.sha };

  const r = await fetch(fileUrl(p), { headers: headers(), cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub lecture impossible (' + r.status + ')');
  const j = await r.json();
  const out = {
    content: j.encoding === 'base64' ? Buffer.from(String(j.content || '').replace(/\s/g, ''), 'base64').toString('utf8') : String(j.content || ''),
    sha: j.sha
  };
  if (ttl > 0) cache.set(p, { content: out.content, sha: out.sha, exp: now + ttl });
  return out;
}
async function putFile(p, content, message, sha, attempts) {
  if (!isConfigured()) throw new Error('GITHUB_TOKEN non configuré sur Vercel.');
  const n = attempts == null ? 3 : attempts;
  const body = {
    message: String(message || 'MAJ ' + p).slice(0, 200),
    content: Buffer.from(content, 'utf8').toString('base64'),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  const r = await fetch(`${API}/repos/${REPO}/contents/${p.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT', headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  if (r.status === 409 && n > 0) {
    // Conflit de SHA : relire la version courante et réessayer.
    const cur = await getFile(p);
    return putFile(p, content, message, cur ? cur.sha : undefined, n - 1);
  }
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error('GitHub écriture impossible (' + r.status + ') ' + t.slice(0, 120));
  }
  cache.delete(p);
  const j = await r.json();
  return { sha: j.content && j.content.sha };
}
async function putBinaryFile(p, buf, message) {
  if (!isConfigured()) throw new Error('GITHUB_TOKEN non configuré sur Vercel.');
  const r = await fetch(`${API}/repos/${REPO}/contents/${p.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      message: String(message || 'Image ' + p).slice(0, 200),
      content: buf.toString('base64'),
      branch: BRANCH
    })
  });
  if (!r.ok) throw new Error('GitHub écriture image impossible (' + r.status + ')');
  return { path: p };
}
async function getJson(p, opts) {
  const f = await getFile(p, opts);
  if (!f) return null;
  try { return JSON.parse(f.content); } catch (e) { return null; }
}
async function putJson(p, data, message) {
  return putFile(p, JSON.stringify(data, null, 2) + '\n', message);
}
async function getArticles(opts) {
  return getJson(ARTICLES_PATH, opts);
}
async function saveArticles(db, message) {
  db.updatedAt = new Date().toISOString();
  return putJson(ARTICLES_PATH, db, message || 'ASWEK : mise à jour des articles');
}
async function getState() {
  return getJson(STATE_PATH);
}
async function saveState(data) {
  return putJson(STATE_PATH, data, 'ASWEK : état des sessions');
}
async function getRawImage(p) {
  const r = await fetch(fileUrl(p), { headers: headers({ Accept: 'application/vnd.github.raw' }), cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub image impossible (' + r.status + ')');
  return Buffer.from(await r.arrayBuffer());
}
function imageContentType(p) {
  const ext = String(p).toLowerCase().split('.').pop();
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[ext] || 'application/octet-stream';
}
function randomHex(n) {
  return crypto.randomBytes(n).toString('hex');
}

module.exports = {
  API, REPO, BRANCH, ARTICLES_PATH, STATE_PATH,
  isConfigured, getFile, putFile, putBinaryFile, getJson, putJson,
  getArticles, saveArticles, getState, saveState,
  getRawImage, imageContentType, randomHex
};
