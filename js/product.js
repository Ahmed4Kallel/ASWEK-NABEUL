/* ResinPro clone - product detail page */

let product = null;
let activeVariation = 0;
let productContent = null;      // contenu généré par IA (data/product-content.json)
let productContentReady = false;

/* ------------------------------------------------------------------ */
/* Chargement du contenu IA (aucun appel réseau externe : fichier local) */
/* ------------------------------------------------------------------ */
function loadProductContent() {
  return fetch('/api/catalog/product-content.json', { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null)
    .then(json => {
      if (json && json.products && product) {
        productContent = json.products[product.slug] || null;
      }
      if (product && typeof window !== 'undefined' && window.ASWEK_ADMIN_CONTENT) {
        const adminContent = window.ASWEK_ADMIN_CONTENT[product.slug];
        if (adminContent) productContent = Object.assign({}, productContent || {}, adminContent);
      }
      return productContent;
    })
    .then(() => (typeof window.ASWEKOverrides !== 'undefined' && window.ASWEKOverrides.ready)
      ? window.ASWEKOverrides.ready
      : Promise.resolve(null))
    .then(() => {
      // seule une description explicitement validée par l'administrateur remplace le texte IA
      const d = (typeof window.ASWEKOverrides !== 'undefined' && product)
        ? window.ASWEKOverrides.approvedDescription(product.slug)
        : null;
      if (d && d.definition) {
        productContent = Object.assign({}, productContent || {}, {
          definition: d.definition,
          advantages: (d.advantages && d.advantages.length) ? d.advantages : (productContent ? productContent.advantages : [])
        });
      }
      productContentReady = true;
      return productContent;
    });
}

/* Contenu de secours si l'IA/fichier indisponible : on n'invente rien. */
function fallbackContent() {
  return {
    definition: product.short || `${product.name} — produit de la gamme ASWEK.`,
    description: product.short || 'La description détaillée de ce produit est en cours de rédaction. Revenez bientôt pour plus d\'informations.',
    usage: [],
    features: [],
    advantages: [],
    howto: '',
    safety: 'Pour toute information de sécurité, veuillez consulter la fiche de données de sécurité (FDS) du produit.',
    unavailable: true
  };
}

function renderBreadcrumb() {
  const c = document.getElementById('breadcrumb');
  const cat = (product.cat || []).find(x => x !== 'aswek' && !x.startsWith('aswek-'));
  const catCrumb = cat
    ? `<a href="category.html?c=${encodeURIComponent(cat)}">${escHTML(prettyCat(cat))}</a><span class="sep">/</span>`
    : '';
  c.innerHTML = `<a href="index.html">Accueil</a><span class="sep">/</span>
    <a href="shop.html">Boutique</a><span class="sep">/</span>
    ${catCrumb}<span class="current">${product.name}</span>`;
}

function isEpoxyResinProduct(p) {
  const cats = p && p.cat ? p.cat : [];
  if (cats.includes('resines-epoxy')) return true;
  const name = (p && p.name ? p.name : '').toLowerCase();
  if (name.includes('resine epoxy') || name.includes('résine epoxy')) return true;
  return false;
}

function renderProductTop() {
  const gallery = (product.gallery && product.gallery.length) ? product.gallery : [product.img];
  const showCalc = isEpoxyResinProduct(product);
  document.body.classList.toggle('mold-product', (product.cat || []).includes('moules'));

  document.getElementById('productTop').innerHTML = `
    <div class="colonna-immagine">
      <div class="product-main-img"><img id="mainImg" src="${gallery[0]}" alt="${escHTML(product.alt || product.name)}"></div>
      <div class="thumbnail-carousel" id="thumbs">
        ${gallery.map((g, i) => `<div class="thumbnail-image ${i === 0 ? 'active' : ''}" data-thumb="${i}"><img src="${g}" alt="${escHTML((product.alt || product.name) + ' — vue ' + (i + 1))}"></div>`).join('')}
      </div>
    </div>
    <div class="colonna-info">
      <h1 class="product-title-h1">${product.name}</h1>
      <div class="small mb-2">SKU : ${product.sku || ('rp-' + product.id)} | Note : ${'★'.repeat(product.rating)}${'☆'.repeat(5 - product.rating)}</div>
      <div class="product-availability">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0b7a4e" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>
        <span class="disponibile">Disponible<span class="d-none d-lg-inline">, prêt à être expédié</span></span>
      </div>
      <div class="costoshipping">
        <span>🕑</span>
        <span>Commandez via WhatsApp : notre équipe vous confirmera les détails de livraison.</span>
      </div>
      <div class="costoshipping">
        <span>🚚</span>
        <span>Livraison : à confirmer avec ASWEK lors de votre commande via WhatsApp.</span>
      </div>
      ${product.variations.length ? `
      <div class="variation-box-container" id="variationBoxes">
        ${product.variations.map((x, i) => `
          <div class="variation-box ${i === activeVariation ? 'active' : ''}" data-variation="${i}">
            <span class="title-option">${x.value}</span>
          </div>`).join('')}
      </div>` : ''}
      <div class="pp-price" id="ppPrice"></div>
      <div class="pp-buy">
        <div class="qty-stepper" id="ppQty"><button type="button" data-q="-1" aria-label="Moins">−</button><span id="ppQtyVal">1</span><button type="button" data-q="1" aria-label="Plus">+</button></div>
        <button type="button" class="btn-primary" id="addCartBtn">Ajouter au panier</button>
        <a class="btn-primary-outline" href="cart.html">Voir le panier</a>
      </div>
      <div class="rp-action-row">
        <button id="wishBtn"><svg viewBox="0 0 21 18" width="16" height="14" fill="currentColor"><path d="M10.5 17.35C7.13 15.41.59 10.7.5 6.01.41.89 6.17-1.43 10.5 2.97 14.83-1.43 20.59.89 20.5 6.01c-.09 4.7-6.63 9.4-10 11.34Z"/></svg> Ajouter aux favoris</button>
        ${showCalc ? `<button id="calcBtn"><img src="images/calculator.svg" alt="" style="width:16px;"> Calculateur de résine</button>` : ''}
      </div>
    </div>`;

  document.getElementById('thumbs').addEventListener('click', e => {
    const t = e.target.closest('[data-thumb]');
    if (!t) return;
    const i = +t.dataset.thumb;
    document.getElementById('mainImg').src = gallery[i];
    document.querySelectorAll('#thumbs .thumbnail-image').forEach((el, k) => el.classList.toggle('active', k === i));
  });

  const boxes = document.getElementById('variationBoxes');
  if (boxes) boxes.addEventListener('click', e => {
    const b = e.target.closest('[data-variation]');
    if (!b) return;
    activeVariation = +b.dataset.variation;
    document.querySelectorAll('.variation-box').forEach(x => x.classList.toggle('active', x === b));
    const nv = product.variations[activeVariation];
    if (nv.img) {
      document.getElementById('mainImg').src = nv.img;
    }
  });

  let ppQty = 1;
  const paintPrice = () => {
    const v = product.variations[activeVariation];
    const pr = v && v.price > 0 ? v.price : product.priceFrom;
    document.getElementById('ppPrice').innerHTML = pr > 0 ? `${money(pr)} <small>TTC</small>` : '';
  };
  paintPrice();
  document.getElementById('ppQty').addEventListener('click', e => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    ppQty = Math.max(1, Math.min(99, ppQty + +b.dataset.q));
    document.getElementById('ppQtyVal').textContent = ppQty;
  });
  if (boxes) boxes.addEventListener('click', paintPrice);
  document.getElementById('addCartBtn').addEventListener('click', () => {
    Cart.add(product.id, activeVariation, ppQty);
    showToast(`${ppQty} × ${product.name} ajouté au panier`);
  });

  document.getElementById('wishBtn').addEventListener('click', () => {
    Store.toggleWish(product.id);
    showToast(Store.inWish(product.id) ? 'Ajouté aux favoris' : 'Retiré des favoris');
  });
  const calcBtn = document.getElementById('calcBtn');
  if (calcBtn) calcBtn.addEventListener('click', openCalculator);
}

function renderShort() {
  const el = document.getElementById('productShort');
  if (!el) return;

  const features = (product.features && product.features.length)
    ? `<div class="iconeprod-grid">${product.features.map(f => `
        <div class="iconeprod">${f.img ? `<img src="${f.img}" alt="">` : ''}<div class="k">${f.label}</div><div class="v">${f.value}</div></div>`).join('')}</div>`
    : '';

  el.innerHTML = `
    <div id="aiDefinition" class="ai-definition ai-loading">
      <div class="ai-skeleton"><span></span><span></span><span></span></div>
      <p class="ai-loading-text">Génération de la définition du produit…</p>
    </div>
    ${features}`;

  renderAIDefinition();
}

function renderAIDefinition() {
  const box = document.getElementById('aiDefinition');
  if (!box) return;

  const paint = () => {
    const c = productContent || fallbackContent();
    const def = c.definition || (product.short || '');
    const adv = (c.advantages && c.advantages.length)
      ? `<ul class="ai-advantages">${c.advantages.map(a => `<li><svg viewBox="0 0 24 24" width="16" height="16"><path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="3"/></svg><span>${a}</span></li>`).join('')}</ul>`
      : '';
    box.classList.remove('ai-loading');
    box.innerHTML = `
      <h3 class="ai-definition-title">Définition</h3>
      ${def ? `<p class="ai-definition-text">${def}</p>` : ''}
      ${adv}
      <p class="ai-note">${c.unavailable
        ? 'Contenu informatif généré automatiquement. Les informations techniques précises sont à vérifier auprès d\'ASWEK.'
        : 'Définition générée par intelligence artificielle à partir des données produit ASWEK. Les caractéristiques précises sont à vérifier sur la fiche technique.'}</p>`;
  };

  if (productContentReady) paint();
  else window.addEventListener('rp:content-ready', paint, { once: true });
}

function renderTabs() {
  document.getElementById('productTabs').innerHTML = `
    <div class="rp-product-tab-nav">
      <button class="rp-product-tab-btn active" data-tab="desc">Description</button>
      <button class="rp-product-tab-btn" data-tab="usage">Utilisations</button>
      <button class="rp-product-tab-btn" data-tab="secu">Information sur la sécurité</button>
      <button class="rp-product-tab-btn" data-tab="avis">Avis</button>
      <button class="rp-product-tab-btn" data-tab="azienda">Avis sur ASWEK</button>
    </div>
    <div class="rp-product-panel active" data-panel="desc" id="panelDesc">
      <div class="ai-skeleton"><span></span><span></span><span></span></div>
    </div>
    <div class="rp-product-panel" data-panel="usage" id="panelUsage">
      <div class="ai-skeleton"><span></span><span></span><span></span></div>
    </div>
    <div class="rp-product-panel" data-panel="secu" id="panelSecu">
      <div class="ai-skeleton"><span></span><span></span><span></span></div>
    </div>
    <div class="rp-product-panel" data-panel="avis">
      <h2>Avis</h2>
      <p class="fw-bold">Trustpilot</p>
      <div class="rp-summary-score" style="font-size:34px;font-weight:700;">${product.rating}.0 <span style="font-size:16px;">★★★★★</span></div>
      <p class="small">Basé sur des avis vérifiés</p>
    </div>
    <div class="rp-product-panel" data-panel="azienda">
      <h2>Avis sur ASWEK</h2>
      <div class="d-flex align-items-center" style="gap:16px;">
        <div style="font-size:40px;font-weight:700;color:var(--green);">4.9</div>
        <div><div class="fw-bold">Basé sur 216 avis</div><div class="small">Google Reviews</div></div>
      </div>
      <div class="row mt-3">
        ${[
          ['Amélie R.', 'Résine de très bonne qualité, résultat impeccable pour mes bijoux.'],
          ['Julien P.', 'Livraison rapide et assistance technique au top. Je recommande !'],
          ['Sophie M.', 'Parfait pour mes coulées épaisses, aucune bulle d’air.'],
          ['Karim B.', 'Excellent rapport qualité/prix, je repasse commande.'],
          ['Léa D.', 'Transparence exceptionnelle, mes créations sont magnifiques.'],
          ['Thomas G.', 'Service client réactif, produit conforme à la description.']
        ].map(([n, t]) => `
          <div class="col-12 col-md-4 mb-3">
            <div style="border:1px solid var(--line);border-radius:10px;padding:14px;height:100%">
              <div class="fw-bold">${n}</div><div class="small" style="color:#f1c40f">★★★★★</div>
              <p class="small mb-0">${t}</p>
            </div>
          </div>`).join('')}
      </div>
    </div>`;

  document.querySelectorAll('.rp-product-tab-btn').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.rp-product-tab-btn').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.rp-product-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === b.dataset.tab));
  }));

  renderAITabs();
}

function renderAITabs() {
  const paint = () => {
    const c = productContent || fallbackContent();

    const desc = document.getElementById('panelDesc');
    if (desc) {
      const paras = (c.description || '').split(/\n{2,}/).filter(Boolean)
        .map(x => `<p>${x}</p>`).join('');
      const feats = (c.features && c.features.length)
        ? `<h3>Caractéristiques</h3><ul class="ai-feature-list">${c.features.map(f => `<li><strong>${f.label} :</strong> ${f.value}</li>`).join('')}</ul>`
        : '';
      desc.innerHTML = `
        <h2>${product.name}</h2>
        ${paras || `<p>${c.definition}</p>`}
        ${feats}`;
    }

    const usage = document.getElementById('panelUsage');
    if (usage) {
      const u = (c.usage && c.usage.length) ? c.usage : [];
      usage.innerHTML = `
        <h2>Utilisations principales</h2>
        ${u.length ? `<ul class="ai-usage-list">${u.map(x => `<li>${x}</li>`).join('')}</ul>` : '<p>Les utilisations détaillées de ce produit seront précisées prochainement. Contactez ASWEK pour plus d\'informations.</p>'}
        ${c.howto ? `<h3>Mode d'emploi</h3><p>${c.howto}</p>` : ''}`;
    }

    const secu = document.getElementById('panelSecu');
    if (secu) {
      secu.innerHTML = `
        <h2>Information sur la sécurité</h2>
        <p>${c.safety || 'Consultez la fiche de données de sécurité (FDS) avant utilisation.'}</p>
        <p class="small ai-note">Ce contenu est fourni à titre informatif et ne remplace pas la fiche technique ou la FDS officielle du produit.</p>`;
    }
  };

  if (productContentReady) paint();
  else window.addEventListener('rp:content-ready', paint, { once: true });
}

function renderRelated() {
  const rel = PRODUCTS.filter(p => p.slug !== product.slug).slice(0, 10);
  const car = document.getElementById('relatedCarousel');
  car.innerHTML = rel.map(p => `<div class="owl-item">${productCardHTML(p)}</div>`).join('');
  document.querySelectorAll('[data-scroll-left]').forEach(b => b.onclick = () => car.scrollBy({ left: -car.clientWidth * .8, behavior: 'smooth' }));
  document.querySelectorAll('[data-scroll-right]').forEach(b => b.onclick = () => car.scrollBy({ left: car.clientWidth * .8, behavior: 'smooth' }));
  bindWishlistButtons();
}

/* ---------- Calculator modal ---------- */
function openCalculator() {
  let modal = document.getElementById('calcModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'calcModal';
    modal.className = 'modal-backdrop';
    modal.innerHTML = `
      <div class="modal-dialog modal-lg">
        <div class="modal-header"><h5>Calculateur de résine</h5><button class="btn-close" data-close-calc>&times;</button></div>
        <div class="modal-body">
          <p class="fw-bold">1. Choisissez le type de coulée</p>
          <div class="d-flex flex-wrap" style="gap:10px;">
            ${['Rectangulaire','Circulaire','Forme irrégulière']
              .map((c, i) => `<button class="variation-box ${i === 0 ? 'active' : ''}" data-calc-type="${c}">${c}</button>`).join('')}
          </div>
          <p class="fw-bold mt-4">2. Entrez les dimensions</p>
          <div class="form-row-2">
            <div class="form-group calc-for-rect"><label>Longueur (cm)</label><input type="number" id="calcL" value="30" min="0"></div>
            <div class="form-group calc-for-rect"><label>Largeur (cm)</label><input type="number" id="calcW" value="20" min="0"></div>
            <div class="form-group calc-for-circle" style="display:none"><label>Diamètre (cm)</label><input type="number" id="calcD" value="20" min="0"></div>
            <div class="form-group calc-for-circle" style="display:none"><label>Poids d'eau équivalent (g)</label><input type="number" id="calcIR" value="0" min="0"></div>
            <div class="form-group"><label>Épaisseur (mm)</label><input type="number" id="calcT" value="10" min="0"></div>
          </div>
          <button class="btn-primary" id="calcCompute">Calculer</button>
          <div id="calcResult" class="mt-3" style="color:var(--green-dark)"></div>
          <p class="small ai-note mt-2">Estimation indicative (densité 1,1 g/cm³, +10 % de marge). Vérifiez toujours le ratio et la fiche technique du produit.</p>
          <hr>
          <h3>Questions fréquemment posées (FAQ)</h3>
          <details><summary>Comment calculer correctement la quantité de résine ?</summary><p class="small">Multipliez volume × densité selon le produit.</p></details>
          <details><summary>Quelle épaisseur est recommandée pour le revêtement ?</summary><p class="small">En général 1 à 3 mm pour un revêtement.</p></details>
          <details><summary>Que faire si la forme est irrégulière ?</summary><p class="small">Pesez un volume d'eau équivalent puis convertissez avec la densité de la résine.</p></details>
          <details><summary>Comment mélanger correctement les composants ?</summary><p class="small">Respectez le ratio A:B indiqué, mélangez lentement.</p></details>
          <p class="mt-3 mb-0"><a href="guides.html" style="color:var(--teal);font-weight:600">Voir tous les guides projet →</a></p>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', e => { if (e.target === modal || e.target.hasAttribute('data-close-calc')) modal.classList.remove('show'); });
    modal.querySelectorAll('[data-calc-type]').forEach(b => b.addEventListener('click', () => {
      modal.querySelectorAll('[data-calc-type]').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      const type = b.dataset.calcType;
      modal.querySelectorAll('.calc-for-rect').forEach(el => el.style.display = type === 'Rectangulaire' ? '' : 'none');
      modal.querySelectorAll('.calc-for-circle').forEach(el => el.style.display = type === 'Rectangulaire' ? 'none' : '');
      const ir = modal.querySelector('#calcIR');
      if (ir) ir.closest('.form-group').style.display = type === 'Forme irrégulière' ? '' : 'none';
      const dEl = modal.querySelector('#calcD');
      if (dEl) dEl.closest('.form-group').style.display = type === 'Circulaire' ? '' : 'none';
    }));
    modal.querySelector('#calcCompute').addEventListener('click', () => {
      const type = (modal.querySelector('[data-calc-type].active') || {}).dataset?.calcType || 'Rectangulaire';
      const L = +modal.querySelector('#calcL').value, W = +modal.querySelector('#calcW').value;
      const T = +modal.querySelector('#calcT').value, D = +modal.querySelector('#calcD').value;
      const IR = +modal.querySelector('#calcIR').value;
      let vol;
      if (type === 'Circulaire') vol = Math.PI * Math.pow(D / 2, 2) * (T / 10) / 1000;
      else if (type === 'Forme irrégulière') vol = IR / 1.1 / 1000;
      else vol = L * W * (T / 10) / 1000;
      if (!isFinite(vol) || vol <= 0) {
        modal.querySelector('#calcResult').innerHTML = '<p class="text-danger">Veuillez saisir des dimensions valides.</p>';
        return;
      }
      const kg = vol * 1.1 * 1.1;
      modal.querySelector('#calcResult').innerHTML = `
        <div class="calc-result-card">
          <div><span class="small text-muted">Volume</span><div class="calc-result-val">${vol.toFixed(3)} L</div></div>
          <div><span class="small text-muted">Résine estimée (A+B)</span><div class="calc-result-val">${kg.toFixed(2)} kg</div></div>
        </div>`;
    });
  }
  modal.classList.add('show');
}

function setSEO() {
  const c = productContent;
  const ov = (typeof window.ASWEKOverrides !== 'undefined' && product) ? (window.ASWEKOverrides.get(product.slug).seo || {}) : {};

  // js/ai/product-ai.js est le propriétaire final des métadonnées SEO
  // (data/ai/seo-alt.json + surcharges admin). Ici on ne pose que des
  // valeurs de repli si ce module n'a pas encore écrit (fichier indisponible).
  const owned = !!window.__ASWEK_SEO_WRITTEN;
  const ensureMeta = (name, content) => {
    if (!content) return;
    let m = document.querySelector(`meta[name="${name}"]`);
    if (m) {
      if (!owned) m.setAttribute('content', content);
      return;
    }
    m = document.createElement('meta');
    m.setAttribute('name', name);
    document.head.appendChild(m);
    m.setAttribute('content', content);
  };

  const title = ov.seo_title || (c && c.seo_title) || (product.name + ' | ASWEK');
  if (!owned) document.title = title;
  ensureMeta('description', ov.seo_desc || (c && c.seo_description) || product.short || product.name);
  ensureMeta('keywords', (ov.keywords && ov.keywords.length) ? ov.keywords.join(', ') : ((c && c.keywords && c.keywords.join(', ')) || ''));

  const setOg = (prop, content) => {
    if (!content) return;
    let m = document.querySelector(`meta[property="${prop}"]`);
    if (!m) { m = document.createElement('meta'); m.setAttribute('property', prop); document.head.appendChild(m); }
    m.setAttribute('content', content);
  };
  setOg('og:title', document.title);
  const descMeta = document.querySelector('meta[name="description"]');
  setOg('og:description', (descMeta && descMeta.content) || product.name);
  setOg('og:image', product.img ? new URL(product.img, location.href).href : '');
  setOg('og:type', 'product');
}

document.addEventListener('DOMContentLoaded', () => {
  const slug = getQuery('p') || getQuery('slug') || getQuery('id');
  product = slug ? (PRODUCTS.find(p => p.slug === slug || String(p.id) === slug) || findProduct(slug)) : PRODUCTS[0];
  document.title = product.name + ' | ASWEK';
  renderBreadcrumb();
  renderProductTop();
  renderShort();
  renderTabs();
  renderRelated();
  observeFadeUps();

  loadProductContent().then(() => {
    setSEO();
    window.dispatchEvent(new Event('rp:content-ready'));
    if (!window.__ASWEK_SEO_WRITTEN && productContent && productContent.seo_title) document.title = productContent.seo_title;
  });
});
