#!/usr/bin/env node
'use strict';
/*
 * Serveur ASWEK : site statique + journalisation des recherches + administration
 * sécurisée des articles (/admin). Aucune dépendance externe.
 *
 *   node server.js            # http://localhost:8099
 *   $env:PORT=3000; node server.js
 *
 * Administration : http://localhost:8099/admin
 *   Identifiants : ASWEK_ADMIN_EMAIL / ASWEK_ADMIN_PASSWORD, sinon
 *   data/admin/credentials.json (généré localement, ignoré par Git).
 *
 * Source de vérité du catalogue : data/articles.json
 * Journal : data/search-log.jsonl  |  Rapport : /api/search-log
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');
const store = require('./lib/catalog-store');
const auth = require('./lib/admin-auth');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8099);
const LOG_FILE = path.join(ROOT, 'data', 'search-log.jsonl');
const ADMIN_HTML = path.join(ROOT, 'admin', 'index.html');

auth.initCredentials();
store.loadArticles();
const purge = setInterval(() => auth.purgeExpired(), 5 * 60 * 1000);
purge.unref();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function safeJoin(root, reqPath) {
  const decoded = decodeURIComponent(reqPath.split('?')[0]);
  const clean = path.normalize(decoded).replace(/^([/\\])+/, '');
  const full = path.join(root, clean);
  if (!full.toLowerCase().startsWith(root.toLowerCase())) return null;
  return full;
}

function appendLog(entry) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n', 'utf8');
  } catch (e) { /* disque non inscriptible : on ignore */ }
}

function readLog() {
  const agg = {};
  try {
    const lines = fs.readFileSync(LOG_FILE, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      let j; try { j = JSON.parse(line); } catch (e) { continue; }
      const key = String(j.q || '').toLowerCase().trim();
      if (!key) continue;
      if (!agg[key]) agg[key] = { q: j.q, count: 0, first: j.ts, last: 0, url: j.url };
      agg[key].count++;
      agg[key].last = j.ts;
    }
  } catch (e) {}
  return Object.values(agg).sort((a, b) => b.count - a.count);
}

/* Fichiers/dossiers jamais servis publiquement (mot de passe admin, sources serveur, journaux, outils). */
const BLOCKED = [/^\/data\/admin(\/|$)/i, /^\/data\/articles\.json$/i, /^\/lib(\/|$)/i,
  /^\/scripts(\/|$)/i, /^\/tools(\/|$)/i, /^\/server\.js$/i,
  /^\/data\/search-log\.jsonl$/i, /(^|\/)\./, /\.(md|bak|log|env|lock)$/i, /^\/package(-lock)?\.json$/i];
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

function sendJSON(res, code, data, extra) {
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }, extra || {}));
  res.end(JSON.stringify(data));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const max = limit || 1024 * 1024;
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > max) { reject(new Error('Corps trop volumineux')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function sendAdminHTML(res) {
  fs.readFile(ADMIN_HTML, (e, buf) => {
    if (e) { res.writeHead(500); res.end('Admin indisponible'); return; }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
    });
    res.end(buf);
  });
}
function requireWrite(req, res) {
  if (!auth.isWriteAllowed(req)) { sendJSON(res, 403, { error: 'Requête refusée (origine non vérifiée).' }); return false; }
  return true;
}
function articleIdFrom(pathname) {
  const m = pathname.match(/^\/api\/admin\/articles\/(\d+)$/);
  return m ? Number(m[1]) : null;
}

async function handleAdminApi(req, res, pathname) {
  const route = pathname.replace(/^\/api\/admin\/?/, '');
  const method = req.method;

  if (route === 'session' && method === 'GET') {
    return sendJSON(res, 200, { authed: !!auth.getSession(req) });
  }
  if (route === 'login' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    let body = {};
    try { body = JSON.parse(await readBody(req, 4096) || '{}'); } catch (e) {}
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (auth.isLocked(req, email)) {
      return sendJSON(res, 429, { error: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.' });
    }
    if (!email || !password || !auth.verifyCredentials(email, password)) {
      const f = auth.recordFailure(req, email);
      return sendJSON(res, 401, {
        error: f.locked ? 'Trop de tentatives. Réessayez dans 15 minutes.' : 'Email ou mot de passe incorrect.',
        locked: f.locked
      });
    }
    auth.clearFailures(req, email);
    const token = auth.createSession();
    res.setHeader('Set-Cookie', auth.sessionCookie(req, token, Math.floor(auth.SESSION_TTL / 1000)));
    return sendJSON(res, 200, { ok: true });
  }
  if (!auth.getSession(req)) return sendJSON(res, 401, { error: 'Authentification requise.' });

  if (route === 'logout' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    auth.destroySession(req);
    res.setHeader('Set-Cookie', auth.sessionCookie(req, '', 0));
    return sendJSON(res, 200, { ok: true });
  }
  if (route === 'categories' && method === 'GET') {
    return sendJSON(res, 200, { categories: store.categoryOptions() });
  }
  if (route === 'articles' && method === 'GET') {
    const db = store.loadArticles();
    const articles = db.articles.slice().sort((a, b) => b.id - a.id);
    return sendJSON(res, 200, {
      articles,
      stats: {
        total: articles.length,
        published: articles.filter(a => a.status === 'published').length,
        draft: articles.filter(a => a.status === 'draft').length
      }
    });
  }
  if (route === 'articles' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req, 512 * 1024)); } catch (e) { return sendJSON(res, 400, { error: 'Données invalides.' }); }
    const db = store.loadArticles();
    let article;
    try { article = store.validateArticleInput(body, db, null); }
    catch (e) { return sendJSON(res, 400, { error: e.message }); }
    db.articles.push(article);
    db.nextId = Math.max(Number(db.nextId) || 900049, article.id + 1);
    store.saveArticles(db);
    return sendJSON(res, 201, { article });
  }
  const id = articleIdFrom(pathname);
  if (id && method === 'GET') {
    const a = store.loadArticles().articles.find(x => x.id === id);
    return a ? sendJSON(res, 200, { article: a }) : sendJSON(res, 404, { error: 'Article introuvable.' });
  }
  if (id && method === 'PUT') {
    if (!requireWrite(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req, 512 * 1024)); } catch (e) { return sendJSON(res, 400, { error: 'Données invalides.' }); }
    const db = store.loadArticles();
    const idx = db.articles.findIndex(x => x.id === id);
    if (idx < 0) return sendJSON(res, 404, { error: 'Article introuvable.' });
    let article;
    try { article = store.validateArticleInput(body, db, db.articles[idx]); }
    catch (e) { return sendJSON(res, 400, { error: e.message }); }
    db.articles[idx] = article;
    store.saveArticles(db);
    return sendJSON(res, 200, { article });
  }
  if (id && method === 'DELETE') {
    if (!requireWrite(req, res)) return;
    const db = store.loadArticles();
    const idx = db.articles.findIndex(x => x.id === id);
    if (idx < 0) return sendJSON(res, 404, { error: 'Article introuvable.' });
    const [removed] = db.articles.splice(idx, 1);
    store.saveArticles(db);
    return sendJSON(res, 200, { ok: true, id: removed.id });
  }
  if (route === 'upload' && method === 'POST') {
    if (!requireWrite(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req, 6 * 1024 * 1024)); } catch (e) { return sendJSON(res, 400, { error: 'Fichier invalide.' }); }
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(body.dataUrl || ''));
    if (!m) return sendJSON(res, 400, { error: 'Format accepté : PNG, JPG, WEBP ou GIF.' });
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
    if (!buf.length || buf.length > 5 * 1024 * 1024) return sendJSON(res, 400, { error: 'Image trop volumineuse (max 5 Mo).' });
    const sig = {
      png: [0x89, 0x50, 0x4e, 0x47],
      jpg: [0xff, 0xd8, 0xff],
      gif: [0x47, 0x49, 0x46, 0x38],
      webp: [0x52, 0x49, 0x46, 0x46]
    }[ext];
    if (!sig || !sig.every((b, i) => buf[i] === b)) return sendJSON(res, 400, { error: 'Contenu de l’image invalide.' });
    const name = store.slugify(path.parse(String(body.filename || 'image')).name) || 'image';
    const file = `${name}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
    const dest = path.join(store.UPLOAD_DIR, file);
    fs.mkdirSync(store.UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(dest, buf);
    return sendJSON(res, 201, { image: 'images/uploads/' + file });
  }
  return sendJSON(res, 404, { error: 'Route inconnue.' });
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  let decoded = '';
  try { decoded = decodeURIComponent(parsed.pathname || '/'); } catch (e) { res.writeHead(400); res.end('Bad Request'); return; }
  if (BLOCKED.some(r => r.test(decoded))) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }

  const pathname = decoded.replace(/\/+$/, '') || '/';

  // API d'administration
  if (pathname.startsWith('/api/admin/')) {
    try { return await handleAdminApi(req, res, pathname); }
    catch (e) { return sendJSON(res, 500, { error: 'Erreur serveur.' }); }
  }

  // Espace administration (/admin)
  if (pathname === '/admin') {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Method Not Allowed'); return; }
    return sendAdminHTML(res);
  }
  if (pathname === '/admin/assets/admin.css' || pathname === '/admin/assets/admin.js' || pathname === '/admin/assets/favicon.svg') {
    let target = safeJoin(ROOT, parsed.pathname);
    if (!target) { res.writeHead(400); res.end('Bad Request'); return; }
    return fs.readFile(target, (e, buf) => {
      if (e) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY'
      });
      res.end(buf);
    });
  }
  if (pathname.startsWith('/admin/')) {
    if (!auth.getSession(req)) { res.writeHead(302, { Location: '/admin', 'Cache-Control': 'no-store' }); res.end(); return; }
    return sendAdminHTML(res);
  }

  // API : journalisation des recherches
  if (parsed.pathname === '/api/search-log') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 8192) req.destroy(); });
      req.on('end', () => {
        let data = {};
        try { data = JSON.parse(body || '{}'); } catch (e) {}
        const q = String(data.q || '').trim().slice(0, 160);
        if (q) appendLog({ q, results: Number(data.results) || 0, url: String(data.url || '').slice(0, 300), ts: Date.now() });
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
        res.end();
      });
      return;
    }
    if (req.method === 'GET') {
      if (!isLocal(req)) { res.writeHead(403); res.end('Forbidden'); return; }
      const report = readLog();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(report, null, 2));
      return;
    }
    res.writeHead(405); res.end('Method Not Allowed'); return;
  }

  //Données publiques dérivées de data/articles.json (articles publiés uniquement)
  if (pathname === '/js/catalog-overlay.js' || pathname === '/api/catalog/overlay.js') {
    const src = store.overlaySource(store.loadArticles().articles);
    res.writeHead(200, {
      'Content-Type': MIME['.js'],
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(src);
    return;
  }
  if (pathname === '/data/product-content.json' || pathname === '/api/catalog/product-content.json') {
    sendJSON(res, 200, store.mergedProductContent(store.loadArticles().articles), { 'Cache-Control': 'no-cache' });
    return;
  }
  if (pathname === '/data/ai/short-descriptions.json' || pathname === '/api/catalog/short-descriptions.json') {
    sendJSON(res, 200, store.mergedShortDescriptions(store.loadArticles().articles), { 'Cache-Control': 'no-cache' });
    return;
  }
  if (pathname === '/api/catalog/image') {
    const rel = store.safeImagePath(parsed.query.path || '');
    if (!rel || !rel.startsWith('images/uploads/')) { res.writeHead(404); res.end('Not found'); return; }
    const img = safeJoin(ROOT, '/' + rel);
    if (!img) { res.writeHead(400); res.end('Bad Request'); return; }
    fs.readFile(img, (e, buf) => {
      if (e) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(img).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
      res.end(buf);
    });
    return;
  }

  // Statique
  let target = safeJoin(ROOT, parsed.pathname === '/' ? '/index.html' : parsed.pathname);
  if (!target) { res.writeHead(400); res.end('Bad Request'); return; }

  fs.stat(target, (err, st) => {
    if (!err && st.isDirectory()) target = path.join(target, 'index.html');
    fs.readFile(target, (e, buf) => {
      if (e) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>404</h1><p>Page introuvable. <a href="/">Retour à l\'accueil</a></p>');
        return;
      }
      const ext = path.extname(target).toLowerCase();
      const noCache = ['.html', '.js', '.css', '.json', '.xml', '.txt'].includes(ext);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': noCache ? 'no-cache' : 'public, max-age=604800',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      });
      res.end(buf);
    });
  });
});

server.listen(PORT, () => {
  console.log(`ASWEK : http://localhost:${PORT}/`);
  console.log(`Administration : http://localhost:${PORT}/admin`);
  console.log(`Journal des recherches : http://localhost:${PORT}/api/search-log`);
});
