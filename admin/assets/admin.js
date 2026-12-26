/* ASWEK — Espace administration (JavaScript natif, aucune dépendance) */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const state = {
    articles: [],
    categories: [],
    stats: { total: 0, published: 0, draft: 0 },
    view: 'dashboard',
    editingId: null,
    deletingId: null
  };
  let toastTimer = null;

  async function api(path, opts) {
    const o = Object.assign({ credentials: 'same-origin', headers: { 'X-Admin-Request': '1' } }, opts || {});
    const res = await fetch('/api/admin' + path, o);
    if (res.status === 404 && path === '/session') {
      throw new Error('Hébergement statique détecté : l’administration nécessite le serveur Node (node server.js) avec stockage persistant.');
    }
    if (res.status === 401 && path !== '/login') {
      showLogin();
      throw new Error('Session expirée, veuillez vous reconnecter.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error((data && data.error) || ('Erreur ' + res.status));
    return data;
  }
  function jsonOpts(method, body) {
    return { method, headers: { 'X-Admin-Request': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  }
  function toast(msg, isError) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.toggle('error', !!isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
  }
  function showError(id, msg) {
    const el = $(id);
    if (!msg) { el.hidden = true; el.textContent = ''; }
    else { el.textContent = msg; el.hidden = false; }
  }
  function showLogin() {
    $('loginView').hidden = false;
    $('appView').hidden = true;
    showError('loginError', '');
  }
  function showApp() {
    $('loginView').hidden = true;
    $('appView').hidden = false;
  }
  function categoryLabel(key) {
    const c = state.categories.find(x => x.key === key);
    return c ? c.label : 'Sans catégorie';
  }
  function formatDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return '—';
    const [y, m, d] = s.split('-');
    return d + '/' + m + '/' + y;
  }

  /* ------------------------------Données ------------------------------ */
  async function loadData() {
    const [a, c] = await Promise.all([api('/articles'), api('/categories')]);
    state.articles = a.articles || [];
    state.stats = a.stats || { total: 0, published: 0, draft: 0 };
    state.categories = c.categories || [];
    renderAll();
  }
  function renderAll() {
    $('statTotal').textContent = state.stats.total;
    $('statPublished').textContent = state.stats.published;
    $('statDraft').textContent = state.stats.draft;
    renderRecent();
    renderTable($('searchInput').value);
    const sel = $('fieldCategory');
    const prev = sel.value;
    sel.innerHTML = '<option value="">Sans catégorie</option>' +
      state.categories.map(c => `<option value="${esc(c.key)}">${esc(c.label)}</option>`).join('');
    if (prev) sel.value = prev;
  }
  function renderRecent() {
    const items = state.articles.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).slice(0, 5);
    $('recentList').innerHTML = items.length ? items.map(a => `
      <div class="recent-row">
        <img src="${esc(a.img)}" alt="">
        <span class="t">${esc(a.name)}</span>
        <span class="badge ${a.status === 'published' ? 'published' : 'draft'}">${a.status === 'published' ? 'Publié' : 'Brouillon'}</span>
        <span class="d">${formatDate(a.publishDate)}</span>
      </div>`).join('') : '<p class="cell-muted">Aucun article pour le moment.</p>';
  }
  function renderTable(query) {
    const q = norm(query).trim();
    const list = state.articles.filter(a => !q || norm(a.name).includes(q))
      .sort((a, b) => b.id - a.id);
    $('articlesCount').textContent = list.length + ' article(s)' + (q ? ' sur ' + state.articles.length : '');
    $('articlesBody').innerHTML = list.map(a => `
      <tr>
        <td><img class="thumb" src="${esc(a.img)}" alt="" loading="lazy"></td>
        <td class="cell-title">${esc(a.name)}<small>${esc(a.short || '')}</small></td>
        <td class="cell-muted">${esc(categoryLabel(a.category))}</td>
        <td class="cell-muted">${formatDate(a.publishDate)}</td>
        <td><span class="badge ${a.status === 'published' ? 'published' : 'draft'}">${a.status === 'published' ? 'Publié' : 'Brouillon'}</span></td>
        <td class="actions-col"><div class="actions">
          <button type="button" class="icon-btn" data-edit="${a.id}">Modifier</button>
          <button type="button" class="icon-btn delete" data-delete="${a.id}">Supprimer</button>
        </div></td>
      </tr>`).join('');
    $('articlesEmpty').hidden = list.length > 0;
  }

  /* ---------------------------- Navigation ---------------------------- */
  const TITLES = { dashboard: 'Tableau de bord', articles: 'Gestion des articles', new: 'Ajouter un article', edit: 'Modifier l’article' };
  function navigate(view, opts) {
    state.view = view;
    const push = !(opts && opts.noPush);
    let path = '/admin';
    if (view === 'dashboard') path = '/admin/dashboard';
    else if (view === 'articles') path = '/admin/articles';
    else if (view === 'new') path = '/admin/articles/new';
    else if (view === 'edit') path = '/admin/articles/' + state.editingId + '/edit';
    if (push && location.pathname !== path) history.pushState({ view }, '', path);

    document.querySelectorAll('.nav-item[data-view]').forEach(b =>
      b.classList.toggle('active', b.dataset.view === (view === 'edit' ? 'articles' : view)));
    $('topbarTitle').textContent = TITLES[view] || 'Administration';
    $('viewDashboard').hidden = view !== 'dashboard';
    $('viewArticles').hidden = view !== 'articles';
    $('viewForm').hidden = view !== 'new' && view !== 'edit';
    closeSidebar();
  }
  function openForm(article) {
    state.editingId = article ? article.id : null;
    $('formTitle').textContent = article ? 'Modifier l’article' : 'Ajouter un article';
    $('fieldTitle').value = article ? article.name : '';
    $('fieldShort').value = article ? (article.short || '') : '';
    $('fieldContent').value = article ? (article.content || '') : '';
    $('fieldImage').value = article ? (article.img || '') : '';
    $('fieldCategory').value = article ? (article.category || '') : '';
    $('fieldDate').value = article ? (article.publishDate || new Date().toISOString().slice(0, 10)) : new Date().toISOString().slice(0, 10);
    $('fieldStatus').value = article ? article.status : 'published';
    $('fieldPrice').value = article ? (article.priceFrom || '') : '';
    showError('formError', '');
    updatePreview($('fieldImage').value);
    navigate(article ? 'edit' : 'new');
  }
  function updatePreview(src) {
    const box = $('imagePreview');
    if (src && /^(images|media)\//.test(src)) box.innerHTML = `<img src="${esc(src)}" alt="Aperçu">`;
    else box.innerHTML = '<span>Aucune image</span>';
  }
  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebarBackdrop').hidden = true;
  }

  /* ------------------------------ Formulaire ------------------------------ */
  async function onImageFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    showError('formError', '');
    if (file.size > 5 * 1024 * 1024) { showError('formError', 'Image trop volumineuse (max 5 Mo).'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const up = await api('/upload', jsonOpts('POST', { filename: file.name, dataUrl: reader.result }));
        $('fieldImage').value = up.image;
        updatePreview(up.image);
        toast('Image importée avec succès.');
      } catch (err) { showError('formError', err.message); }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }
  async function onSave(e) {
    e.preventDefault();
    showError('formError', '');
    const payload = {
      title: $('fieldTitle').value.trim(),
      short: $('fieldShort').value.trim(),
      content: $('fieldContent').value.trim(),
      image: $('fieldImage').value.trim(),
      category: $('fieldCategory').value,
      publishDate: $('fieldDate').value,
      status: $('fieldStatus').value,
      price: $('fieldPrice').value
    };
    if (!payload.title) return showError('formError', 'Le titre est obligatoire.');
    if (!payload.image) return showError('formError', 'Veuillez importer ou indiquer une image principale.');
    $('saveBtn').disabled = true;
    try {
      const path = state.editingId ? '/articles/' + state.editingId : '/articles';
      await api(path, jsonOpts(state.editingId ? 'PUT' : 'POST', payload));
      await loadData();
      toast(state.editingId ? 'Article mis à jour et publié sur le site.' : 'Article enregistré.');
      navigate('articles');
    } catch (err) { showError('formError', err.message); }
    finally { $('saveBtn').disabled = false; }
  }

  /* ---------------------------- Suppression ---------------------------- */
  function askDelete(id) {
    const a = state.articles.find(x => x.id === id);
    if (!a) return;
    state.deletingId = id;
    $('confirmTitle').textContent = 'Supprimer « ' + a.name + ' » ?';
    $('confirmModal').hidden = false;
  }
  async function confirmDelete() {
    const id = state.deletingId;
    if (!id) return;
    $('confirmDelete').disabled = true;
    try {
      await api('/articles/' + id, { method: 'DELETE', headers: { 'X-Admin-Request': '1' } });
      $('confirmModal').hidden = true;
      state.deletingId = null;
      await loadData();
      toast('Article supprimé du site public.');
    } catch (err) { toast(err.message, true); }
    finally { $('confirmDelete').disabled = false; }
  }

  /* ------------------------------ Événements ------------------------------ */
  function bind() {
    $('togglePassword').addEventListener('click', () => {
      const inp = $('loginPassword');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('eyeOpen').hidden = show;
      $('eyeClosed').hidden = !show;
      $('togglePassword').setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
    });
    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showError('loginError', '');
      $('loginSubmit').disabled = true;
      try {
        await api('/login', jsonOpts('POST', {
          email: $('loginEmail').value.trim(),
          password: $('loginPassword').value
        }));
        $('loginPassword').value = '';
        showApp();
        await loadData();
        navigateFromPath(true);
      } catch (err) { showError('loginError', err.message); }
      finally { $('loginSubmit').disabled = false; }
    });
    $('logoutBtn').addEventListener('click', async () => {
      try { await api('/logout', jsonOpts('POST')); } catch (e) {}
      state.articles = [];
      showLogin();
      history.replaceState({}, '', '/admin');
    });
    document.querySelectorAll('.nav-item[data-view]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.view === 'new') openForm(null);
      else navigate(b.dataset.view);
    }));
    document.addEventListener('click', (e) => {
      const go = e.target.closest('[data-go]');
      if (go) {
        if (go.dataset.go === 'new') openForm(null);
        else navigate(go.dataset.go);
      }
      const edit = e.target.closest('[data-edit]');
      if (edit) {
        const a = state.articles.find(x => x.id === Number(edit.dataset.edit));
        if (a) openForm(a);
      }
      const del = e.target.closest('[data-delete]');
      if (del) askDelete(Number(del.dataset.delete));
    });
    $('searchInput').addEventListener('input', (e) => renderTable(e.target.value));
    $('imageFile').addEventListener('change', onImageFile);
    $('fieldImage').addEventListener('input', (e) => updatePreview(e.target.value.trim()));
    $('articleForm').addEventListener('submit', onSave);
    $('confirmCancel').addEventListener('click', () => { $('confirmModal').hidden = true; state.deletingId = null; });
    $('confirmDelete').addEventListener('click', confirmDelete);
    $('menuToggle').addEventListener('click', () => {
      $('sidebar').classList.add('open');
      $('sidebarBackdrop').hidden = false;
    });
    $('sidebarBackdrop').addEventListener('click', closeSidebar);
    window.addEventListener('popstate', () => navigateFromPath(true));
  }
  function navigateFromPath(noPush) {
    const m = location.pathname.match(/^\/admin\/articles\/(\d+)\/edit$/);
    if (m) {
      const a = state.articles.find(x => x.id === Number(m[1]));
      if (a) openForm(a);
      else navigate('articles', { noPush });
      return;
    }
    if (location.pathname === '/admin/articles/new') return openForm(null);
    if (location.pathname === '/admin/articles') return navigate('articles', { noPush });
    return navigate('dashboard', { noPush });
  }
  async function boot() {
    bind();
    try {
      const s = await api('/session');
      if (s.authed) {
        showApp();
        await loadData();
        navigateFromPath(true);
      } else showLogin();
    } catch (e) {
      showLogin();
      showError('loginError', e.message);
    }
  }
  boot();
})();
