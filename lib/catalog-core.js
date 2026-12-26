#!/usr/bin/env node
'use strict';
/*
 * Fonctions pures de transformation du catalogue ASWEK.
 * Partagées entre le serveur Node local (lib/catalog-store.js) et les
 * fonctions serverless Vercel (lib/vercel-handler.js) : une seule logique
 * pour dériver le catalogue public des articles publiés.
 */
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
function categoryMapFrom(categories) {
  const map = new Map();
  for (const top of (Array.isArray(categories) ? categories : [])) {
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
function categoryOptionsFrom(categories) {
  return [...categoryMapFrom(categories).values()].map(c => ({ key: c.key, label: c.label }));
}
function catFromCategory(map, key) {
  const info = map.get(String(key || ''));
  return info ? info.cat.slice() : ['aswek'];
}
function primaryCategory(map, a) {
  const found = (Array.isArray(a.cat) ? a.cat : []).find(c => map.has(c));
  return found || '';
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
  const published = (Array.isArray(articles) ? articles : []).filter(a => a.status === 'published');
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
  return { products, content, shorts, generatedAt: new Date().toISOString() };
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
function mergedProductContent(base, articles) {
  const baseData = base && typeof base === 'object' ? base : { version: 1, products: {} };
  const out = Object.assign({}, baseData, { products: Object.assign({}, baseData.products || {}) });
  const pub = buildPublic(articles);
  for (const slug of Object.keys(out.products)) delete out.products[slug];
  for (const slug of Object.keys(baseData.products || {})) {
    if (!pub.content[slug]) out.products[slug] = baseData.products[slug];
  }
  Object.assign(out.products, pub.content);
  return out;
}
function mergedShortDescriptions(base, articles) {
  const baseData = base && typeof base === 'object' ? base : { items: [] };
  const pub = buildPublic(articles);
  const publishedSlugs = new Set(pub.products.map(p => p.slug));
  const items = (Array.isArray(baseData.items) ? baseData.items : [])
    .filter(it => it && publishedSlugs.has(it.slug) && !(it.slug in pub.shorts));
  for (const slug of Object.keys(pub.shorts)) {
    items.push({ slug, accroche: pub.shorts[slug] });
  }
  return Object.assign({}, baseData, { items });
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
function validateArticleInput(body, db, existing, catMap) {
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
  const id = existing ? existing.id : (Number(db.nextId) || 900049);
  const slug = existing ? existing.slug : nextSlug(title, id, db.articles);
  const base = existing || {
    id, slug, sku: 'aswek-' + id, stock: 'En stock', cur: 'TND',
    badge: '', badgeClass: '', rating: 0, features: []
  };
  const cat = catFromCategory(catMap, category);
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
  esc, slugify, safeImagePath,
  categoryMapFrom, categoryOptionsFrom, catFromCategory, primaryCategory,
  toPublicProduct, buildPublic, overlaySource,
  mergedProductContent, mergedShortDescriptions, nextSlug, validateArticleInput
};
