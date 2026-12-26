#!/usr/bin/env node
'use strict';
/*
 * Source de vérité des articles/produits ASWEK (serveur Node local).
 *
 * data/articles.json stocke les articles réels (catalogue initial importé depuis
 * js/data.js + data/product-content.json), avec leur statut published/draft.
 * Les fichiers publics générés (js/catalog-overlay.js) et les réponses API
 * dynamiques du serveur sont dérivés de ce seul fichier : aucun article en
 * brouillon n'est jamais exposé publiquement.
 *
 * La logique pure de transformation est mutualisée dans lib/catalog-core.js
 * avec les fonctions serverless Vercel.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const core = require('./catalog-core');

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
function loadBaseCatalog() {
  const sb = { console };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(DATA_JS, 'utf8') + '\n;__O__={PRODUCTS,CATEGORIES};', sb);
  return sb.__O__;
}
function categoryMap() {
  return core.categoryMapFrom(loadBaseCatalog().CATEGORIES);
}
function categoryOptions() {
  return core.categoryOptionsFrom(loadBaseCatalog().CATEGORIES);
}
function catFromCategory(key) {
  return core.catFromCategory(categoryMap(), key);
}
function seedArticles() {
  const { PRODUCTS } = loadBaseCatalog();
  const cmap = categoryMap();
  const content = (readJson(CONTENT_FILE, {}).products) || {};
  const today = new Date().toISOString().slice(0, 10);
  const articles = PRODUCTS.map(p => {
    const c = content[p.slug] || {};
    const full = String(c.description || c.definition || p.short || '').trim();
    const short = String(p.short || (c.definition || '').split(/\n{2,}/)[0] || '').trim();
    return Object.assign({}, p, {
      short,
      content: full,
      category: core.primaryCategory(cmap, p),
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
function writeOverlay(db) {
  fs.mkdirSync(path.dirname(OVERLAY_FILE), { recursive: true });
  const tmp = OVERLAY_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, core.overlaySource(db.articles), 'utf8');
  fs.renameSync(tmp, OVERLAY_FILE);
}
function saveArticles(db) {
  db.updatedAt = new Date().toISOString();
  writeJsonAtomic(ARTICLES_FILE, db);
  writeOverlay(db);
}
function mergedProductContent(articles) {
  return core.mergedProductContent(readJson(CONTENT_FILE, { version: 1, products: {} }), articles);
}
function mergedShortDescriptions(articles) {
  return core.mergedShortDescriptions(readJson(SHORTS_FILE, { items: [] }), articles);
}
function validateArticleInput(body, db, existing) {
  return core.validateArticleInput(body, db, existing, categoryMap());
}

module.exports = {
  ROOT, ARTICLES_FILE, OVERLAY_FILE, UPLOAD_DIR,
  readJson, writeJsonAtomic, safeImagePath: core.safeImagePath, slugify: core.slugify,
  loadArticles, saveArticles, buildPublic: core.buildPublic, overlaySource: core.overlaySource, writeOverlay,
  mergedProductContent, mergedShortDescriptions,
  categoryOptions, catFromCategory, validateArticleInput
};
