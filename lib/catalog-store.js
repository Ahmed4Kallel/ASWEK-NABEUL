#!/usr/bin/env node
'use strict';
/*
 * Source de vérité des articles/produits ASWEK.
 *
 * data/articles.json stocke les articles réels (catalogue initial importé depuis
 * js/data.js + data/product-content.json), avec leur statut published/draft.
 * Les fichiers publics générés (js/catalog-overlay.js) et les réponses API
 * dynamiques du serveur sont dérivés de ce seul fichier : aucun article en
 * brouillon n'est jamais exposé publiquement.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const ARTICLES_FILE = path.join(ROOT, 'data', 'articles.json');
const OVERLAY_FILE = path.join(ROOT, 'js', 'catalog-overlay.js');
const DATA_JS = path.join(ROOT, 'js', 'data.js');
const CONTENT_FILE = path.join(ROOT, 'data', 'product-content.json');
const SHORTS_FILE = path.join(ROOT, 'data', 'ai', 'short-descriptions.json');
const UPLOAD_DIR = path.join(ROOT, 'images', 'uploads');

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return fallback; }
}
function writeJsonAtomic(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, p);
}
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function slugify(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
}
function safeImagePath(v) {
  const s = String(v || '').trim();
  if (!/^(images|media)\/[A-Za-z0-9._\-\/]+$/.test(s) || s.includes('..')) return '';
  return s;
}
function loadBaseCatalog() {
  const sb = { console };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(DATA_JS, 'utf8') + '\n;__O__={PRODUCTS,CATEGORIES};', sb);
  return sb.__O__;
}
function categoryMap() {
  const { CATEGORIES } = loadBaseCatalog();
  const map = new Map();
  for (const top of CATEGORIES) {
    const topKey = new URL('http://x/' + top.url).searchParams.get('c') || '';
    for (const grp of (top.groups || [])) {
      const key = new URL('http://x/' + grp.url).searchParams.get('c') || '';
      if (key) map.set(key, {
        key,
        label: top.name + ' → ' + grp.name,
        topKey,
        cat: ['aswek', topKey, key],
        name: grp.name
      });
    }
  }
  return map;
}
function categoryOptions() {
  return [...categoryMap().values()].map(c => ({ key: c.key, label: c.label }));
}
function catFromCategory(key) {
  const info = categoryMap().get(String(key || ''));
  return info ? info.cat.slice() : ['aswek'];
}
function primaryCategory(a) {
  const known = categoryMap();
  const found = (Array.isArray(a.cat) ? a.cat : []).find(c => known.has(c));
  return found || '';
}
function seedArticles() {
  const { PRODUCTS } = loadBaseCatalog();
  const content = (readJson(CONTENT_FILE, {}).products) || {};
  const today = new Date().toISOString().slice(0, 10);
  const articles = PRODUCTS.map(p => {
    const c = content[p.slug] || {};
    const full = String(c.description || c.definition || p.short || '').trim();
    const short = String(p.short || (c.definition || '').split(/\n{2,}/)[0] || '').trim();
    return Object.assign({}, p, {
      short,
      content: full,
      category: primaryCategory(p),
      publishDate: String(c.generated_at || today).slice(0, 10),
      status: 'published',
      createdAt: c.generated_at || today,
      updatedAt: today
    });
  });
  const maxId = articles.reduce((m, a) => Math.max(m, Number(a.id) || 0), 900000);
  const db = { version: 1, updatedAt: new Date().toISOString(), nextId: maxId + 1, articles };
  writeJsonAtomic(ARTICLES_FILE, db);
  writeOverlay(db);
  return db;
}
function loadArticles() {
  if (!fs.existsSync(ARTICLES_FILE)) return seedArticles();
  const db = readJson(ARTICLES_FILE, null);
  if (!db || !Array.isArray(db.articles)) return seedArticles();
  return db;
}
function toPublicProduct(a) {
  const p = Object.assign({}, a);
  for (const k of ['status', 'content', 'publishDate', 'category', 'createdAt', 'updatedAt']) delete p[k];
  p.name = esc(a.name || '');
  p.short = esc(a.short || '');
  p.alt = esc(a.alt || a.name || '');
  p.img = safeImagePath(a.img);
  p.gallery = (Array.isArray(a.gallery) && a.gallery.length) ? a.gallery.map(safeImagePath).filter(Boolean) : (p.img ? [p.img] : []);
  p.variations = Array.isArray(a.variations) ? a.variations.map(v => Object.assign({}, v, {
    value: esc(v.value || ''),
    img: safeImagePath(v.img)
  })) : [];
  p.features = Array.isArray(a.features) ? a.features.map(f => ({
    label: esc(f.label || ''), value: esc(f.value || ''),
    img: safeImagePath(f.img)
  })) : [];
  p.priceFrom = Number(a.priceFrom) || 0;
  p.priceTo = Number(a.priceTo) || 0;
  p.rating = Number(a.rating) || 0;
  return p;
}
function buildPublic(articles) {
  const published = articles.filter(a => a.status === 'published');
  const products = published.map(toPublicProduct);
  const content = {};
  const shorts = {};
  for (const a of published) {
    if (!a.slug) continue;
    if (a.content) {
      const firstPara = String(a.content).split(/\n{2,}/).map(x => x.trim()).filter(Boolean)[0] || a.short || '';
      content[a.slug] = {
        definition: esc(String(firstPara).slice(0, 320)),
        description: esc(String(a.content))
      };
    }
    if (a.short) shorts[a.slug] = esc(a.short);
  }
  return {
    products,
    content,
    shorts,
    generatedAt: new Date().toISOString()
  };
}
function overlaySource(articles) {
  const pub = buildPublic(articles);
  return `/* Généré par l'administration ASWEK — articles publiés uniquement. */\n` +
    `(function () {\n` +
    `  var PUBLISHED = ${JSON.stringify(pub.products)};\n` +
    `  var CONTENT = ${JSON.stringify(pub.content)};\n` +
    `  var SHORTS = ${JSON.stringify(pub.shorts)};\n` +
    `  if (typeof PRODUCTS !== 'undefined' && Array.isArray(PRODUCTS)) {\n` +
    `    PRODUCTS.splice(0, PRODUCTS.length, ...PUBLISHED);\n` +
    `  }\n` +
    `  window.ASWEK_ADMIN_CONTENT = CONTENT;\n` +
    `  window.ASWEK_ADMIN_SHORTS = SHORTS;\n` +
    `})();\n`;
}
function writeOverlay(db) {
  fs.mkdirSync(path.dirname(OVERLAY_FILE), { recursive: true });
  const tmp = OVERLAY_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, overlaySource(db.articles), 'utf8');
  fs.renameSync(tmp, OVERLAY_FILE);
}
function saveArticles(db) {
  db.updatedAt = new Date().toISOString();
  writeJsonAtomic(ARTICLES_FILE, db);
  writeOverlay(db);
}
function mergedProductContent(articles) {
  const base = readJson(CONTENT_FILE, { version: 1, products: {} });
  const out = Object.assign({}, base, { products: Object.assign({}, base.products || {}) });
  const pub = buildPublic(articles);
  for (const slug of Object.keys(out.products)) delete out.products[slug];
  for (const slug of Object.keys(base.products || {})) {
    if (!pub.content[slug]) out.products[slug] = base.products[slug];
  }
  Object.assign(out.products, pub.content);
  return out;
}
function mergedShortDescriptions(articles) {
  const base = readJson(SHORTS_FILE, { items: [] });
  const pub = buildPublic(articles);
  const publishedSlugs = new Set(pub.products.map(p => p.slug));
  const items = (Array.isArray(base.items) ? base.items : [])
    .filter(it => it && publishedSlugs.has(it.slug) && !(it.slug in pub.shorts));
  for (const slug of Object.keys(pub.shorts)) {
    items.push({ slug, accroche: pub.shorts[slug] });
  }
  return Object.assign({}, base, { items });
}
function nextSlug(title, id, articles) {
  const base = slugify(title) || ('article-' + id);
  const taken = new Set(articles.map(a => a.slug));
  if (!taken.has(base)) return base;
  let cand = base + '-' + id;
  let i = 2;
  while (taken.has(cand)) cand = base + '-' + id + '-' + i++;
  return cand;
}
function validateArticleInput(body, articles, existing) {
  const title = String(body.title || '').trim().slice(0, 180);
  if (!title) throw new Error('Le titre est obligatoire.');
  const short = String(body.short || '').trim().slice(0, 500);
  const content = String(body.content || '').trim().slice(0, 30000);
  const image = safeImagePath(body.image);
  if (!image) throw new Error('Une image principale valide est obligatoire.');
  const category = String(body.category || '');
  const status = body.status === 'draft' ? 'draft' : 'published';
  const publishDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.publishDate || ''))
    ? String(body.publishDate) : new Date().toISOString().slice(0, 10);
  const price = Math.max(0, Math.min(999999, Number(body.price) || 0));
  const id = existing ? existing.id : (Number(articles.nextId) || 900049);
  const slug = existing ? existing.slug : nextSlug(title, id, articles.articles);
  const base = existing || {
    id, slug, sku: 'aswek-' + id, stock: 'En stock', cur: 'TND',
    badge: '', badgeClass: '', rating: 0, features: []
  };
  const cat = catFromCategory(category);
  const variations = price > 0
    ? [{ value: 'Standard', price, id: id * 10, img: image }]
    : [];
  return Object.assign({}, base, {
    id, slug,
    name: title,
    short,
    content,
    img: image,
    cat,
    category,
    publishDate,
    status,
    priceFrom: price,
    priceTo: price,
    gallery: [image],
    alt: title,
    variations,
    createdAt: base.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
}

module.exports = {
  ROOT, ARTICLES_FILE, OVERLAY_FILE, UPLOAD_DIR,
  readJson, writeJsonAtomic, safeImagePath, slugify,
  loadArticles, saveArticles, buildPublic, overlaySource, writeOverlay,
  mergedProductContent, mergedShortDescriptions,
  categoryOptions, catFromCategory, validateArticleInput
};
