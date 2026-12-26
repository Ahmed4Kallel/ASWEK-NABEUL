#!/usr/bin/env node
'use strict';
/*
 * Gestionnaire HTTP unique pour les fonctions serverless Vercel.
 *
 * Routes :
 *   /api/admin/*                       — authentification + CRUD articles + upload
 *   /api/admin-page                    — protection serveur des routes /admin/*
 *   /api/catalog/overlay.js            — catalogue public (articles publiés uniquement)
 *   /api/catalog/product-content.json  — contenus détaillés publics
 *   /api/catalog/short-descriptions.json — descriptions courtes publiques
 *   /api/catalog/image?path=...        — images téléversées (stockées sur GitHub)
 *   /api/blocked                       — 404
 *
 * Source de vérité : data/articles.json dans le dépôt GitHub.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const core = require('./catalog-core');
const gh = require('./github-store');
const auth = require('./vercel-auth');

const textCache = new Map(); // relPath -> { text, exp }

function send(res, code, data, extra) {
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  const isJson = typeof data !== 'string';
  res.statusCode = code;
  const headers = Object.assign({
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }, extra || {});
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(body);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const max = limit || 1024 * 1024;
    req.on('data', c => {
      size += c.length;
      if (size > max) { reject(new Error('Corps trop volumineux')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function localText(rel) {
  try { return fs.readFileSync(path.join(process.cwd(), rel), 'utf8'); } catch (e) { return null; }
}
async function repoText(rel, ttlMs) {
  const ttl = ttlMs || 0;
  const now = Date.now();
  const hit = textCache.get(rel);
  if (ttl > 0 && hit && hit.exp > now) return hit.text;
  let text = null;
  try {
    const f = await gh.getFile(rel, { cacheTtlMs: ttl });
    if (f) text = f.content;
  } catch (e) { /* repli sur le fichier du déploiement */ }
  if (text == null) text = localText(rel);
  if (text != null && ttl > 0) textCache.set(rel, { text, exp: now + ttl });
  return text;
}
function readJsonText(text, fallback) {
  try { return JSON.parse(text); } catch (e) { return fallback; }
}
async function baseCatalog() {
  const src = await repoText('js/data.js', 10 * 60 * 1000);
  if (!src) return { PRODUCTS: [], CATEGORIES: [] };
  const sb = { console };
  vm.createContext(sb);
  vm.runInContext(src + '\n;__O__={PRODUCTS,CATEGORIES};', sb);
  return sb.__O__;
}
async function categoryOptions() {
  return core.categoryOptionsFrom((await baseCatalog()).CATEGORIES);
}
async function categoryMap() {
  return core.categoryMapFrom((await baseCatalog()).CATEGORIES);
}
async function loadArticles(fresh) {
  try {
    const db = await gh.getArticles({ cacheTtlMs: fresh ? 0 : 3000 });
    if (db && Array.isArray(db.articles)) return db;
  } catch (e) { /* repli sur le fichier généré du déploiement */ }
  const local = localText('data/articles.json');
  const db = readJsonText(local, null);
  return db && Array.isArray(db.articles) ? db : { version: 1, nextId: 900049, articles: [] };
}
async function saveArticles(db, message) {
  if (!gh.isConfigured()) {
    throw new Error('GITHUB_TOKEN non configuré sur Vercel : la persistance est impossible.');
  }
  return gh.saveArticles(db, message);
}
function requireWrite(req, res) {
  if (!auth.isWriteAllowed(req)) {
    send(res, 403, { error: 'Requête refusée (origine non vérifiée).' });
    return false;
  }
  return true;
}
function articleIdFrom(pathname) {
  const m = pathname.match(/^\/api\/admin\/articles\/(\d+)$/);
  return m ? Number(m[1]) : null;
}
function statsOf(articles) {
  return {
    total: articles.length,
    published: articles.filter(a => a.status === 'published').length,
    draft: articles.filter(a => a.status === 'draft').length
  };
}

async function handleAdminApi(req, res, pathname) {
  const route = pathname.replace(/^\/api\/admin\/?/, '');
  const method = req.method || 'GET';

  if (route === 'session' && method === 'GET') {
    return send(res, 200, { authed: !!(await auth.getSession(req)) });
  }
  if (route === 'login' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    if (!auth.isConfigured()) {
      return send(res, 503, { error: 'Administration non configurée : définissez ASWEK_ADMIN_EMAIL et ASWEK_ADMIN_PASSWORD dans Vercel.' });
    }
    let body = {};
    try { body = JSON.parse(await readBody(req, 4096) || '{}'); } catch (e) {}
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (await auth.isLocked(req, email)) {
      return send(res, 429, { error: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.' });
    }
    if (!email || !password || !auth.verifyCredentials(email, password)) {
      const f = await auth.recordFailure(req, email);
      return send(res, 401, {
        error: f.locked ? 'Trop de tentatives. Réessayez dans 15 minutes.' : 'Email ou mot de passe incorrect.',
        locked: f.locked
      });
    }
    await auth.clearFailures(req, email);
    const token = auth.createSession();
    res.setHeader('Set-Cookie', auth.sessionCookie(req, token, Math.floor(auth.SESSION_TTL / 1000)));
    return send(res, 200, { ok: true });
  }
  if (!(await auth.getSession(req))) return send(res, 401, { error: 'Authentification requise.' });

  if (route === 'logout' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    await auth.destroySession(req);
    res.setHeader('Set-Cookie', auth.sessionCookie(req, '', 0));
    return send(res, 200, { ok: true });
  }
  if (route === 'categories' && method === 'GET') {
    return send(res, 200, { categories: await categoryOptions() });
  }
  if (route === 'articles' && method === 'GET') {
    const articles = (await loadArticles(true)).articles.slice().sort((a, b) => b.id - a.id);
    return send(res, 200, { articles, stats: statsOf(articles) });
  }
  if (route === 'articles' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req, 512 * 1024)); } catch (e) { return send(res, 400, { error: 'Données invalides.' }); }
    try {
      const db = await loadArticles(true);
      const article = core.validateArticleInput(body, db, null, await categoryMap());
      db.articles.push(article);
      db.nextId = Math.max(Number(db.nextId) || 900049, article.id + 1);
      await saveArticles(db, 'ASWEK : ajout de « ' + article.name + ' »');
      return send(res, 201, { article });
    } catch (e) {
      return send(res, /GITHUB_TOKEN/.test(e.message) ? 503 : 400, { error: e.message });
    }
  }
  const id = articleIdFrom(pathname);
  if (id && method === 'GET') {
    const a = (await loadArticles(true)).articles.find(x => x.id === id);
    return a ? send(res, 200, { article: a }) : send(res, 404, { error: 'Article introuvable.' });
  }
  if (id && method === 'PUT') {
    if (!requireWrite(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req, 512 * 1024)); } catch (e) { return send(res, 400, { error: 'Données invalides.' }); }
    try {
      const db = await loadArticles(true);
      const idx = db.articles.findIndex(x => x.id === id);
      if (idx < 0) return send(res, 404, { error: 'Article introuvable.' });
      const article = core.validateArticleInput(body, db, db.articles[idx], await categoryMap());
      db.articles[idx] = article;
      await saveArticles(db, 'ASWEK : modification de « ' + article.name + ' »');
      return send(res, 200, { article });
    } catch (e) {
      return send(res, /GITHUB_TOKEN/.test(e.message) ? 503 : 400, { error: e.message });
    }
  }
  if (id && method === 'DELETE') {
    if (!requireWrite(req, res)) return;
    try {
      const db = await loadArticles(true);
      const idx = db.articles.findIndex(x => x.id === id);
      if (idx < 0) return send(res, 404, { error: 'Article introuvable.' });
      const [removed] = db.articles.splice(idx, 1);
      await saveArticles(db, 'ASWEK : suppression de « ' + removed.name + ' »');
      return send(res, 200, { ok: true, id: removed.id });
    } catch (e) {
      return send(res, /GITHUB_TOKEN/.test(e.message) ? 503 : 400, { error: e.message });
    }
  }
  if (route === 'upload' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req, 6 * 1024 * 1024)); } catch (e) { return send(res, 400, { error: 'Fichier invalide.' }); }
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(body.dataUrl || ''));
    if (!m) return send(res, 400, { error: 'Format accepté : PNG, JPG, WEBP ou GIF.' });
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
    if (!buf.length || buf.length > 5 * 1024 * 1024) return send(res, 400, { error: 'Image trop volumineuse (max 5 Mo).' });
    const sig = {
      png: [0x89, 0x50, 0x4e, 0x47],
      jpg: [0xff, 0xd8, 0xff],
      gif: [0x47, 0x49, 0x46, 0x38],
      webp: [0x52, 0x49, 0x46, 0x46]
    }[ext];
    if (!sig || !sig.every((b, i) => buf[i] === b)) return send(res, 400, { error: 'Contenu de l’image invalide.' });
    if (!gh.isConfigured()) return send(res, 503, { error: 'GITHUB_TOKEN non configuré sur Vercel.' });
    const name = core.slugify(path.parse(String(body.filename || 'image')).name) || 'image';
    const file = `${name}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
    const dest = 'images/uploads/' + file;
    try {
      await gh.putBinaryFile(dest, buf, 'ASWEK : image ' + file);
      return send(res, 201, { image: dest });
    } catch (e) {
      return send(res, 502, { error: e.message });
    }
  }
  return send(res, 404, { error: 'Route inconnue.' });
}

async function handleCatalog(req, res, pathname, query) {
  const route = pathname.replace(/^\/api\/catalog\/?/, '');
  if (route === 'overlay.js' && req.method === 'GET') {
    const db = await loadArticles(false);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(core.overlaySource(db.articles));
    return;
  }
  if (route === 'product-content.json' && req.method === 'GET') {
    const db = await loadArticles(false);
    const base = readJsonText(await repoText('data/product-content.json', 10 * 60 * 1000), { version: 1, products: {} });
    return send(res, 200, core.mergedProductContent(base, db.articles), { 'Cache-Control': 'no-cache' });
  }
  if (route === 'short-descriptions.json' && req.method === 'GET') {
    const db = await loadArticles(false);
    const base = readJsonText(await repoText('data/ai/short-descriptions.json', 10 * 60 * 1000), { items: [] });
    return send(res, 200, core.mergedShortDescriptions(base, db.articles), { 'Cache-Control': 'no-cache' });
  }
  if (route === 'image' && req.method === 'GET') {
    const p = core.safeImagePath(String(query.path || ''));
    if (!p || !p.startsWith('images/uploads/')) return send(res, 404, 'Not found');
    if (!gh.isConfigured()) return send(res, 404, 'Not found');
    try {
      const buf = await gh.getRawImage(p);
      if (!buf) return send(res, 404, 'Not found');
      res.statusCode = 200;
      res.setHeader('Content-Type', gh.imageContentType(p));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(buf);
      return;
    } catch (e) { return send(res, 502, 'Image indisponible'); }
  }
  return send(res, 404, 'Not found');
}

function sendAdminPage(req, res) {
  const html = localText('admin/index.html');
  if (html == null) return send(res, 500, 'Admin indisponible');
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
  res.end(html);
}

async function handle(req, res) {
  const raw = req.url || '/';
  const i = raw.indexOf('?');
  const pathname = (i >= 0 ? raw.slice(0, i) : raw).replace(/\/+$/, '') || '/';
  const query = Object.fromEntries(new URLSearchParams(i >= 0 ? raw.slice(i + 1) : ''));

  if (pathname.startsWith('/api/admin/')) {
    try { return await handleAdminApi(req, res, pathname); }
    catch (e) { console.error('Admin API error:', e); return send(res, 500, { error: 'Erreur serveur.' }); }
  }
  // Sur Vercel, les rewrites conservent parfois l'URL d'origine dans req.url.
  if (pathname === '/api/catalog/' || pathname.startsWith('/images/uploads/')) {
    const catalogPath = pathname.startsWith('/images/uploads/')
      ? '/api/catalog/image?path=' + pathname.slice(1)
      : raw;
    const ci = catalogPath.indexOf('?');
    const cp = (ci >= 0 ? catalogPath.slice(0, ci) : catalogPath);
    const cq = Object.fromEntries(new URLSearchParams(ci >= 0 ? catalogPath.slice(ci + 1) : ''));
    try { return await handleCatalog(req, res, cp, cq); }
    catch (e) { console.error('Catalog API error:', e); return send(res, 500, 'Erreur serveur.'); }
  }
  if (pathname.startsWith('/api/catalog/')) {
    try { return await handleCatalog(req, res, pathname, query); }
    catch (e) { console.error('Catalog API error:', e); return send(res, 500, 'Erreur serveur.'); }
  }
  if (pathname === '/api/admin-page' || /^\/admin\/(dashboard|articles(\/.*)?)$/.test(pathname)) {
    if (!(await auth.getSession(req))) {
      res.statusCode = 302;
      res.setHeader('Location', '/admin');
      res.setHeader('Cache-Control', 'no-store');
      res.end();
      return;
    }
    return sendAdminPage(req, res);
  }
  return send(res, 404, 'Not found');
}

module.exports = { handle };
