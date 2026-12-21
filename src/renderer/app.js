// Warren — renderer (the canvas shell).
// Pure model logic lives in ../model/canvas-model.mjs; this file wires it to
// the DOM: cards (each holding a live <webview>), pan/zoom, drag/resize,
// focus mode, cross-page search, JSON Canvas export/import and autosave.

import { CanvasModel, normalizeUrl, hostOf } from '../model/canvas-model.mjs';

const api = window.warren;
const $ = (sel) => document.querySelector(sel);

const els = {
  toolbar: $('#toolbar'),
  canvas: $('#canvas'),
  world: $('#world'),
  empty: $('#empty'),
  emptyNew: $('#empty-new'),
  emptyImport: $('#empty-import'),
  address: $('#address'),
  openForm: $('#open-form'),
  newBtn: $('#new-btn'),
  zoomOut: $('#zoom-out'),
  zoomIn: $('#zoom-in'),
  zoomLabel: $('#zoom-label'),
  fitBtn: $('#fit-btn'),
  searchBtn: $('#search-btn'),
  searchPanel: $('#search'),
  searchInput: $('#search-input'),
  searchClose: $('#search-close'),
  searchStatus: $('#search-status'),
  searchResults: $('#search-results'),
  exportBtn: $('#export-btn'),
  importBtn: $('#import-btn'),
  fileInput: $('#file-input'),
  helpBtn: $('#help-btn'),
  help: $('#help'),
  helpClose: $('#help-close'),
  hint: $('#hint'),
  focusPill: $('#focus-pill'),
  toast: $('#toast'),
  dropVeil: $('#drop-veil'),
};

const ICONS = {
  back: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3 5 8l5 5"/></svg>',
  forward: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m6 3 5 5-5 5"/></svg>',
  reload: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.5V5h-2.5"/></svg>',
  focus: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="m4 4 8 8M12 4l-8 8"/></svg>',
};

const state = {
  model: new CanvasModel(),
  info: null,
  elements: new Map(), // pageId -> card element
  ui: new Map(), // pageId -> { ready, loading, error, favicon, canBack, canFwd, guestId }
  guests: new Map(), // guest webContents id -> pageId
  textCache: new Map(), // pageId -> { url, at, text }
  search: { open: false, query: '', results: null, seq: 0, timer: null, activeIndex: -1, searchable: 0 },
  helpOpen: false,
  toastTimer: null,
  saveTimer: null,
  lastExport: null,
};

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function uiFor(pageId) {
  let ui = state.ui.get(pageId);
  if (!ui) {
    ui = { ready: false, loading: true, error: null, favicon: null, canBack: false, canFwd: false, guestId: null };
    state.ui.set(pageId, ui);
  }
  return ui;
}

function webviewFor(pageId) {
  const el = state.elements.get(pageId);
  return el ? el.querySelector('webview') : null;
}

function canvasSize() {
  return { w: els.canvas.clientWidth || 1440, h: els.canvas.clientHeight || 820 };
}

// ---------------------------------------------------------------- toasts

function showToast(message, ms = 3200) {
  els.toast.hidden = false;
  els.toast.textContent = message;
  // force a frame so the transition runs when going hidden -> shown
  void els.toast.offsetWidth;
  els.toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 240);
  }, ms);
}

// ---------------------------------------------------------------- cards

function createCard(page) {
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.pageId = page.id;

  const head = document.createElement('div');
  head.className = 'card-head';
  head.innerHTML = `
    <span class="favicon"></span>
    <span class="card-title"></span>
    <span class="card-host"></span>
    <span class="card-actions">
      <button class="card-btn nav" data-act="back" title="Back">${ICONS.back}</button>
      <button class="card-btn nav" data-act="forward" title="Forward">${ICONS.forward}</button>
      <button class="card-btn" data-act="reload" title="Reload">${ICONS.reload}</button>
      <button class="card-btn" data-act="focus" title="Focus mode (Space) — Esc to return">${ICONS.focus}</button>
      <button class="card-btn close" data-act="close" title="Close page">${ICONS.close}</button>
    </span>`;

  const body = document.createElement('div');
  body.className = 'card-body';

  const wv = document.createElement('webview');
  wv.setAttribute('partition', 'persist:warren');
  wv.setAttribute('preload', state.info.webviewPreload);
  wv.setAttribute('allowpopups', '');
  wv.setAttribute('webpreferences', 'contextIsolation=yes,nodeIntegration=no');
  wv.setAttribute('src', page.url);
  body.appendChild(wv);

  const err = document.createElement('div');
  err.className = 'card-error';
  const errTitle = document.createElement('strong');
  errTitle.textContent = "Couldn't load this page";
  const errMsg = document.createElement('span');
  errMsg.className = 'err-msg';
  const errUrl = document.createElement('span');
  errUrl.className = 'url';
  const errBtn = document.createElement('button');
  errBtn.className = 'btn btn-sm';
  errBtn.dataset.act = 'retry';
  errBtn.textContent = 'Try again';
  err.append(errTitle, errMsg, errUrl, errBtn);
  body.appendChild(err);

  card.append(head, body);

  for (const dir of ['e', 's', 'se']) {
    const handle = document.createElement('div');
    handle.className = `resize ${dir}`;
    handle.dataset.dir = dir;
    card.appendChild(handle);
  }

  // ---- header: select, drag, double-click focus, buttons ----
  head.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    selectPage(page.id);
    if (event.target.closest('button[data-act]')) return;
    if (event.detail >= 2) {
      event.preventDefault();
      toggleFocus(page.id);
      return;
    }
    startDrag(event, page.id);
  });

  head.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-act]');
    if (!btn) return;
    event.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'back') safeCall(wv, 'goBack');
    else if (act === 'forward') safeCall(wv, 'goForward');
    else if (act === 'reload') reloadPage(page.id);
    else if (act === 'focus') toggleFocus(page.id);
    else if (act === 'close') closePage(page.id);
    btn.blur();
  });

  errBtn.addEventListener('click', () => reloadPage(page.id));

  card.addEventListener(
    'mousedown',
    (event) => {
      if (event.button !== 0) return;
      if (event.target.closest('.card-head') || event.target.closest('.resize')) return;
      selectPage(page.id);
    },
    true,
  );

  for (const handle of card.querySelectorAll('.resize')) {
    handle.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      selectPage(page.id);
      startResize(event, page.id, handle.dataset.dir);
    });
  }

  // ---- guest page events ----
  wv.addEventListener('dom-ready', () => {
    const ui = uiFor(page.id);
    ui.ready = true;
    try {
      const gid = wv.getWebContentsId();
      ui.guestId = gid;
      state.guests.set(gid, page.id);
    } catch {
      /* not attached yet */
    }
    updateNavButtons(page.id);
  });

  wv.addEventListener('did-start-loading', () => {
    const ui = uiFor(page.id);
    ui.loading = true;
    syncCardChrome(page);
  });

  wv.addEventListener('did-stop-loading', () => {
    const ui = uiFor(page.id);
    ui.loading = false;
    syncCardChrome(page);
    updateNavButtons(page.id);
  });

  wv.addEventListener('did-navigate', (event) => {
    onGuestNavigated(page, event.url);
  });

  wv.addEventListener('did-navigate-in-page', (event) => {
    if (event.isMainFrame) onGuestNavigated(page, event.url);
  });

  wv.addEventListener('page-title-updated', (event) => {
    if (event.title) page.title = event.title;
    state.textCache.delete(page.id);
    syncCardChrome(page);
    scheduleSave();
  });

  wv.addEventListener('page-favicon-updated', (event) => {
    if (event.favicons && event.favicons.length) {
      uiFor(page.id).favicon = event.favicons[0];
      syncCardChrome(page);
    }
  });

  wv.addEventListener('did-finish-load', () => {
    const ui = uiFor(page.id);
    ui.ready = true;
    ui.loading = false;
    ui.error = null;
    state.textCache.delete(page.id);
    syncCardChrome(page);
    updateNavButtons(page.id);
  });

  wv.addEventListener('did-fail-load', (event) => {
    if (!event.isMainFrame || event.errorCode === -3) return; // -3 = ERR_ABORTED
    const ui = uiFor(page.id);
    ui.loading = false;
    ui.error = { code: event.errorCode, desc: event.errorDescription || 'Network error', url: event.validatedURL || page.url };
    syncCardChrome(page);
  });

  wv.addEventListener('ipc-message', (event) => {
    const payload = event.args && event.args[0];
    if (event.channel === 'warren:open-link' && payload && payload.url) {
      openLinkFromPage(page.id, payload.url);
    } else if (event.channel === 'warren:hello') {
      uiFor(page.id).preload = true;
    } else if (event.channel === 'warren:zoom' && payload && Number.isFinite(payload.deltaY)) {
      zoomCanvasFromPage(page, payload.deltaY);
    } else if (event.channel === 'warren:activate') {
      selectPage(page.id);
    } else if (event.channel === 'warren:exit-focus') {
      exitFocus();
    }
  });

  return card;
}

function safeCall(obj, method, ...args) {
  try {
    if (obj && typeof obj[method] === 'function') return obj[method](...args);
  } catch {
    /* guest not ready */
  }
  return undefined;
}

function onGuestNavigated(page, url) {
  if (!url) return;
  page.url = url;
  const ui = uiFor(page.id);
  ui.error = null;
  ui.ready = false;
  ui.favicon = null;
  state.textCache.delete(page.id);
  syncCardChrome(page);
  updateNavButtons(page.id);
  scheduleSave();
}

function updateNavButtons(pageId) {
  const wv = webviewFor(pageId);
  const page = state.model.getPage(pageId);
  if (!wv || !page) return;
  const ui = uiFor(pageId);
  ui.canBack = !!safeCall(wv, 'canGoBack');
  ui.canFwd = !!safeCall(wv, 'canGoForward');
  syncCardChrome(page);
}

function syncCardChrome(page) {
  const el = state.elements.get(page.id);
  if (!el) return;
  const ui = uiFor(page.id);
  const host = hostOf(page.url);

  const titleEl = el.querySelector('.card-title');
  const title = page.title || (ui.ready || !ui.loading ? host || 'Untitled' : 'Loading…');
  if (titleEl.textContent !== title) titleEl.textContent = title;

  const hostEl = el.querySelector('.card-host');
  if (hostEl.textContent !== host) hostEl.textContent = host;

  const favEl = el.querySelector('.favicon');
  if (ui.favicon) {
    if (favEl.dataset.src !== ui.favicon) {
      favEl.dataset.src = ui.favicon;
      favEl.textContent = '';
      favEl.classList.add('has-img');
      favEl.style.backgroundImage = `url(${JSON.stringify(ui.favicon)})`;
    }
  } else if (favEl.classList.contains('has-img') || favEl.dataset.src) {
    delete favEl.dataset.src;
    favEl.classList.remove('has-img');
    favEl.style.backgroundImage = '';
  }
  if (!favEl.classList.contains('has-img')) {
    const letter = (host.replace(/^[^a-z0-9]+/i, '')[0] || '?').toUpperCase();
    if (favEl.textContent !== letter) favEl.textContent = letter;
  }

  el.classList.toggle('loading', !!ui.loading && !ui.error);
  el.classList.toggle('load-error', !!ui.error);
  if (ui.error) {
    const msg = el.querySelector('.err-msg');
    if (msg) msg.textContent = `${ui.error.desc} · ${ui.error.code}`;
    const urlEl = el.querySelector('.card-error .url');
    if (urlEl) urlEl.textContent = ui.error.url || page.url;
  }

  const back = el.querySelector('[data-act="back"]');
  if (back) back.disabled = !ui.canBack;
  const fwd = el.querySelector('[data-act="forward"]');
  if (fwd) fwd.disabled = !ui.canFwd;
  const focusBtn = el.querySelector('[data-act="focus"]');
  if (focusBtn) {
    const focused = state.model.focusId === page.id;
    focusBtn.title = focused ? 'Back to the canvas (Esc)' : 'Focus mode (Space) — Esc to return';
    focusBtn.classList.toggle('active', focused);
  }
}

// ---------------------------------------------------------------- render

function render() {
  const model = state.model;
  const { w: cw, h: ch } = canvasSize();
  const focused = model.focusId ? model.getPage(model.focusId) : null;
  const v = model.viewport;

  // sync DOM cards to model pages
  const alive = new Set(model.pages.map((p) => p.id));
  for (const [id, el] of [...state.elements]) {
    if (alive.has(id)) continue;
    el.remove();
    state.elements.delete(id);
    const ui = state.ui.get(id);
    if (ui && ui.guestId && state.guests.get(ui.guestId) === id) state.guests.delete(ui.guestId);
    state.ui.delete(id);
    state.textCache.delete(id);
  }
  for (const p of model.pages) {
    if (state.elements.has(p.id)) continue;
    const el = createCard(p);
    state.elements.set(p.id, el);
    els.world.appendChild(el);
  }

  // world transform
  els.world.style.transform = focused ? 'translate(0px, 0px) scale(1)' : `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;

  // dot grid follows pan & zoom
  const step = Math.max(10, 28 * (focused ? 1 : v.zoom));
  const gx = focused ? 0 : ((v.x % step) + step) % step;
  const gy = focused ? 0 : ((v.y % step) + step) % step;
  els.canvas.style.backgroundSize = `${step}px ${step}px`;
  els.canvas.style.backgroundPosition = `${gx}px ${gy}px`;

  // cards
  for (const p of model.pages) {
    const el = state.elements.get(p.id);
    const isFocused = !!focused && focused.id === p.id;
    const rect =
      focused && isFocused
        ? { x: 8, y: 8, w: Math.max(360, cw - 16), h: Math.max(260, ch - 16) }
        : { x: p.x, y: p.y, w: p.width, h: p.height };
    el.style.left = `${rect.x}px`;
    el.style.top = `${rect.y}px`;
    el.style.width = `${rect.w}px`;
    el.style.height = `${rect.h}px`;
    el.style.zIndex = isFocused ? '10' : p.id === model.selectedId ? '5' : '1';
    el.classList.toggle('selected', p.id === model.selectedId);
    el.classList.toggle('focused', isFocused);
    el.classList.toggle('away', !!focused && !isFocused);
    el.classList.toggle('narrow', rect.w < 440);
    syncCardChrome(p);
  }

  // chrome
  els.empty.hidden = model.pages.length > 0 || !!focused;
  els.zoomLabel.textContent = `${Math.round(v.zoom * 100)}%`;
  els.searchPanel.hidden = !state.search.open;
  els.help.hidden = !state.helpOpen;
  els.hint.hidden = !!focused || model.pages.length === 0;
  els.focusPill.hidden = !focused;
  els.searchBtn.classList.toggle('active', state.search.open);
  els.canvas.classList.toggle('is-focused', !!focused);
}

function pulseCard(pageId) {
  const el = state.elements.get(pageId);
  if (!el) return;
  el.classList.remove('pulse');
  void el.offsetWidth;
  el.classList.add('pulse');
  setTimeout(() => el.classList.remove('pulse'), 800);
}

// ---------------------------------------------------------------- page ops

function selectPage(pageId) {
  if (state.model.selectedId === pageId) return;
  state.model.select(pageId);
  render();
}

function defaultSizeNear(page) {
  return {
    width: clamp(page ? page.width : 560, 480, 720),
    height: clamp(page ? page.height : 420, 340, 560),
  };
}

function viewCenterWorld() {
  const { w, h } = canvasSize();
  return state.model.screenToWorld(w / 2, h / 2);
}

function openNewPage(url, { width = 560, height = 420 } = {}) {
  const normalized = normalizeUrl(url);
  if (!normalized) {
    showToast("That doesn't look like a link we can open.");
    return null;
  }
  if (state.model.focusId) exitFocus();
  const source = state.model.selectedId ? state.model.getPage(state.model.selectedId) : null;
  let page;
  if (source) {
    page = state.model.openNextTo(source.id, { url: normalized, width, height });
  } else {
    const c = viewCenterWorld();
    page = state.model.openAtCenter({ url: normalized, cx: c.x, cy: c.y, width, height });
  }
  render();
  scheduleSave();
  if (page) pulseCard(page.id);
  return page;
}

function openLinkFromPage(sourceId, rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) return null;
  const src = state.model.getPage(sourceId);
  const { width, height } = defaultSizeNear(src);
  if (state.model.focusId) exitFocus();
  let page;
  if (src) {
    page = state.model.openNextTo(sourceId, { url, width, height });
  } else {
    const c = viewCenterWorld();
    page = state.model.openAtCenter({ url, cx: c.x, cy: c.y, width, height });
  }
  render();
  scheduleSave();
  if (page) pulseCard(page.id);
  return page;
}

function reloadPage(pageId) {
  const wv = webviewFor(pageId);
  const page = state.model.getPage(pageId);
  if (!wv || !page) return;
  const ui = uiFor(pageId);
  ui.error = null;
  ui.loading = true;
  syncCardChrome(page);
  try {
    if (ui.error) wv.loadURL(page.url);
    else wv.reload();
  } catch {
    try {
      wv.setAttribute('src', page.url);
    } catch {
      /* ignore */
    }
  }
}

function closePage(pageId) {
  if (!state.model.removePage(pageId)) return;
  if (state.search.open) runSearch(state.search.query);
  render();
  scheduleSave();
}

// ---------------------------------------------------------------- focus mode

function sendFocusFlag() {
  for (const [id, el] of state.elements) {
    const wv = el.querySelector('webview');
    if (wv) safeCall(wv, 'send', 'warren:set-focus', state.model.focusId === id);
  }
}

function enterFocus(pageId) {
  const page = state.model.getPage(pageId);
  if (!page) return;
  state.model.select(pageId);
  state.model.focusId = pageId;
  closeSearch();
  closeHelp();
  if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
  render();
  sendFocusFlag();
  scheduleSave();
}

function exitFocus() {
  if (!state.model.focusId) return;
  state.model.focusId = null;
  render();
  sendFocusFlag();
  scheduleSave();
}

function toggleFocus(pageId) {
  if (state.model.focusId === pageId) exitFocus();
  else enterFocus(pageId);
}

// ---------------------------------------------------------------- search

function pagesSearchable() {
  let n = 0;
  for (const p of state.model.pages) if (webviewFor(p.id)) n++;
  return n;
}

function withTimeout(promise, ms, fallback) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(fallback);
      }
    }, ms);
    Promise.resolve(promise)
      .then((value) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

async function getPageText(page) {
  const cached = state.textCache.get(page.id);
  if (cached && cached.url === page.url && Date.now() - cached.at < 20000) return cached.text;
  const wv = webviewFor(page.id);
  if (!wv || !uiFor(page.id).ready) return '';
  const text = await withTimeout(
    wv.executeJavaScript(
      `(() => { try {
        const root = document.querySelector('main article, article, main, [role="main"]') || document.body;
        const b = root || document.body;
        return b ? String(b.innerText || '').slice(0, 250000) : '';
      } catch (e) { return ''; } })()`,
    ),
    2500,
    '',
  );
  const value = typeof text === 'string' ? text : '';
  state.textCache.set(page.id, { url: page.url, at: Date.now(), text: value });
  return value;
}

function snippetAround(haystack, index, length) {
  const start = Math.max(0, index - 64);
  const end = Math.min(haystack.length, index + length + 96);
  const text = haystack.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${text}${end < haystack.length ? '…' : ''}`;
}

function markedSnippet(snippet, query) {
  const frag = document.createDocumentFragment();
  if (!query) {
    frag.append(document.createTextNode(snippet));
    return frag;
  }
  const lower = snippet.toLowerCase();
  const needle = query.toLowerCase();
  let from = 0;
  let at = lower.indexOf(needle);
  while (at !== -1) {
    if (at > from) frag.append(document.createTextNode(snippet.slice(from, at)));
    const mark = document.createElement('mark');
    mark.textContent = snippet.slice(at, at + needle.length);
    frag.append(mark);
    from = at + needle.length;
    at = lower.indexOf(needle, from);
  }
  if (from < snippet.length) frag.append(document.createTextNode(snippet.slice(from)));
  return frag;
}

async function runSearch(rawQuery) {
  const query = String(rawQuery ?? '').trim();
  state.search.query = query;
  const seq = ++state.search.seq;
  if (!query) {
    stopFindInPageAll();
    state.search.results = null;
    renderSearchStatus();
    renderSearchResults();
    return;
  }
  renderSearchStatus(true);
  const pages = state.model.pages.slice();
  const results = [];
  for (const page of pages) {
    const text = await getPageText(page);
    if (seq !== state.search.seq) return;
    const haystack = `${page.title || ''}\n${text}`;
    const hay = haystack.toLowerCase();
    const needle = query.toLowerCase();
    let at = hay.indexOf(needle);
    const first = at;
    let count = 0;
    while (at !== -1 && count < 999) {
      count++;
      at = hay.indexOf(needle, at + needle.length);
    }
    if (count > 0) {
      results.push({ pageId: page.id, page, count, snippet: snippetAround(haystack, first, needle.length) });
    }
  }
  if (seq !== state.search.seq) return;
  results.sort((a, b) => b.count - a.count);
  state.search.results = results;
  state.search.activeIndex = results.length ? 0 : -1;
  renderSearchStatus();
  renderSearchResults();
}

function renderSearchStatus(searching = false) {
  const n = pagesSearchable();
  const q = state.search.query;
  if (searching) {
    els.searchStatus.textContent = `Searching ${n} page${n === 1 ? '' : 's'} for “${q}”…`;
    return;
  }
  if (!q) {
    els.searchStatus.textContent = `Search the text of all ${n} page${n === 1 ? '' : 's'} on this canvas. Click a result to jump to it and highlight the matches.`;
    return;
  }
  const results = state.search.results || [];
  if (!results.length) {
    els.searchStatus.textContent = `No page contains “${q}”.`;
    return;
  }
  const total = results.reduce((sum, r) => sum + r.count, 0);
  els.searchStatus.textContent = `${total} match${total === 1 ? '' : 'es'} for “${q}” across ${results.length} page${results.length === 1 ? '' : 's'}. Click one to jump there.`;
}

function renderSearchResults() {
  const wrap = els.searchResults;
  wrap.replaceChildren();
  const results = state.search.results || [];
  const q = state.search.query;
  results.forEach((result, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `result${index === state.search.activeIndex ? ' active' : ''}`;
    btn.dataset.pageId = result.pageId;

    const top = document.createElement('div');
    top.className = 'result-top';
    const title = document.createElement('span');
    title.className = 'result-title';
    title.textContent = result.page.title || hostOf(result.page.url) || 'Untitled';
    const count = document.createElement('span');
    count.className = 'result-count';
    count.textContent = `${result.count} match${result.count === 1 ? '' : 'es'}`;
    top.append(title, count);

    const host = document.createElement('span');
    host.className = 'result-host';
    host.textContent = hostOf(result.page.url);

    const snippet = document.createElement('span');
    snippet.className = 'result-snippet';
    snippet.append(markedSnippet(result.snippet, q));

    btn.append(top, host, snippet);
    btn.addEventListener('click', () => gotoResult(index));
    wrap.appendChild(btn);
  });
}

function stopFindInPageAll() {
  for (const p of state.model.pages) {
    const wv = webviewFor(p.id);
    if (wv) safeCall(wv, 'stopFindInPage', 'clearSelection');
  }
}

function gotoResult(index) {
  const results = state.search.results || [];
  const result = results[index];
  if (!result) return;
  const page = state.model.getPage(result.pageId);
  if (!page) return;
  const q = state.search.query;
  const wasFocused = !!state.model.focusId;
  state.model.focusId = null;
  state.model.select(page.id);
  const { w, h } = canvasSize();
  state.model.centerOn(page.id, w, h, { padding: 56, maxZoom: 1 });
  closeSearch({ keepHighlights: true });
  render();
  if (wasFocused) sendFocusFlag();
  const wv = webviewFor(page.id);
  if (wv && q) safeCall(wv, 'findInPage', q, { findNext: false, forward: true });
  scheduleSave();
}

function openSearch() {
  state.search.open = true;
  closeHelp();
  render();
  els.searchInput.focus();
  els.searchInput.select();
  renderSearchStatus();
  renderSearchResults();
}

function closeSearch({ keepHighlights = false } = {}) {
  clearTimeout(state.search.timer);
  const wasOpen = state.search.open;
  const hadQuery = !!state.search.query;
  state.search.open = false;
  state.search.query = '';
  state.search.results = null;
  state.search.seq++;
  if (els.searchInput.value) els.searchInput.value = '';
  if (!keepHighlights && (hadQuery || wasOpen)) stopFindInPageAll();
  if (wasOpen) render();
  renderSearchStatus();
  renderSearchResults();
}

// ---------------------------------------------------------------- help

function toggleHelp() {
  state.helpOpen = !state.helpOpen;
  if (state.helpOpen) closeSearch();
  render();
}

function closeHelp() {
  if (!state.helpOpen) return;
  state.helpOpen = false;
  render();
}

// ---------------------------------------------------------------- viewport

function zoomBy(factor) {
  const { w, h } = canvasSize();
  if (state.model.focusId) exitFocus();
  state.model.zoomAt(factor, w / 2, h / 2);
  render();
  scheduleSave();
}

function resetZoomTo100() {
  const { w, h } = canvasSize();
  if (state.model.focusId) exitFocus();
  state.model.setZoom(1, w / 2, h / 2);
  render();
  scheduleSave();
}

function fitAll() {
  const { w, h } = canvasSize();
  if (state.model.focusId) exitFocus();
  state.model.fit(w, h, 72);
  render();
  scheduleSave();
}

function centerOnPage(pageId) {
  const { w, h } = canvasSize();
  if (state.model.focusId) exitFocus();
  state.model.select(pageId);
  state.model.centerOn(pageId, w, h, { padding: 56, maxZoom: 1 });
  render();
  scheduleSave();
}

// ---------------------------------------------------------------- drag / resize / pan

let drag = null;
let pan = null;

function startDrag(event, pageId) {
  const page = state.model.getPage(pageId);
  if (!page) return;
  drag = { kind: 'move', pageId, sx: event.clientX, sy: event.clientY, ox: page.x, oy: page.y };
  state.elements.get(pageId)?.classList.add('dragging');
  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('mouseup', onDragEnd, { once: true });
  event.preventDefault();
}

function startResize(event, pageId, dir) {
  const page = state.model.getPage(pageId);
  if (!page) return;
  drag = { kind: 'resize', pageId, dir, sx: event.clientX, sy: event.clientY, ow: page.width, oh: page.height };
  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('mouseup', onDragEnd, { once: true });
  event.preventDefault();
}

function onDragMove(event) {
  if (!drag) return;
  const zoom = state.model.viewport.zoom; // resize/drag never happen in focus mode
  const dx = (event.clientX - drag.sx) / zoom;
  const dy = (event.clientY - drag.sy) / zoom;
  if (drag.kind === 'move') {
    state.model.movePage(drag.pageId, drag.ox + dx, drag.oy + dy);
  } else {
    const width = drag.dir.includes('e') ? drag.ow + dx : drag.ow;
    const height = drag.dir.includes('s') ? drag.oh + dy : drag.oh;
    state.model.resizePage(drag.pageId, { width, height });
  }
  render();
}

function onDragEnd() {
  window.removeEventListener('mousemove', onDragMove);
  if (!drag) return;
  state.elements.get(drag.pageId)?.classList.remove('dragging');
  drag = null;
  scheduleSave();
}

function onCanvasMouseDown(event) {
  if (event.target !== els.canvas && event.target !== els.world) return;
  if (state.model.focusId) return;
  if (event.button !== 0 && event.button !== 1) return;
  closeHelp();
  if (state.model.selectedId) {
    state.model.select(null);
    render();
  }
  pan = { sx: event.clientX, sy: event.clientY, ox: state.model.viewport.x, oy: state.model.viewport.y };
  els.canvas.classList.add('panning');
  event.preventDefault();
}

function onWindowMouseMove(event) {
  if (!pan) return;
  state.model.setViewport({ x: pan.ox + (event.clientX - pan.sx), y: pan.oy + (event.clientY - pan.sy) });
  render();
}

function onWindowMouseUp() {
  if (!pan) return;
  pan = null;
  els.canvas.classList.remove('panning');
  scheduleSave();
}

function onWheel(event) {
  if (state.model.focusId) return;
  if (event.target.closest && event.target.closest('.search-panel')) return;
  if (event.target.closest && event.target.closest('.help')) return;
  event.preventDefault();
  const rect = els.canvas.getBoundingClientRect();
  if (event.ctrlKey || event.metaKey) {
    const factor = Math.exp(-event.deltaY * 0.0022);
    state.model.zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
  } else {
    state.model.panBy(-event.deltaX, -event.deltaY);
  }
  render();
  scheduleSave();
}

// ---------------------------------------------------------------- persistence

function scheduleSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveNow, 500);
}

async function saveNow() {
  clearTimeout(state.saveTimer);
  try {
    await api.saveState(JSON.stringify(state.model.toJSONCanvas(), null, 2));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- export / import

function exportStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

async function exportCanvas() {
  try {
    const doc = state.model.toJSONCanvas();
    const res = await api.exportCanvas(JSON.stringify(doc, null, 2), `warren-rabbit-hole-${exportStamp()}.json`);
    state.lastExport = res;
    showToast(`Exported ${doc.nodes.length} page${doc.nodes.length === 1 ? '' : 's'} → ${res.path}`, 4200);
    return res;
  } catch (err) {
    showToast(`Export failed: ${err.message}`, 5000);
    throw err;
  }
}

async function importCanvasText(text) {
  const incoming = CanvasModel.fromJSONCanvas(text);
  if (!incoming.pages.length) throw new Error('That canvas has no link pages to import');
  // Local pages are machine-specific: a shared map's file://.../start.html
  // card becomes the recipient's own start page instead of a broken path.
  for (const p of incoming.pages) {
    if (/^file:\/\//i.test(p.url) && /\/start\.html$/i.test(p.url)) p.url = state.info.startUrl;
  }
  const skipped = incoming.skippedNodes || 0;
  state.model.replaceWith(incoming);
  state.textCache.clear();
  state.search.query = '';
  state.search.results = null;
  state.search.seq++;
  els.searchInput.value = '';
  state.search.open = false;
  state.helpOpen = false;
  stopFindInPageAll();
  render();
  scheduleSave();
  showToast(
    `Imported ${incoming.pages.length} page${incoming.pages.length === 1 ? '' : 's'}${skipped ? ` (skipped ${skipped} non-link node${skipped === 1 ? '' : 's'})` : ''}`,
    3800,
  );
  return incoming.pages.length;
}

async function handleFile(file) {
  if (!file) return;
  try {
    await importCanvasText(await file.text());
  } catch (err) {
    showToast(`Import failed: ${err.message}`, 5200);
  }
}

// ---------------------------------------------------------------- wiring

function wireToolbar() {
  els.openForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = els.address.value.trim();
    if (!raw) return;
    const page = openNewPage(raw);
    if (page) {
      els.address.value = '';
      els.address.blur();
    }
  });

  els.newBtn.addEventListener('click', () => {
    openNewPage(state.info.startUrl, { width: 800, height: 700 });
    els.newBtn.blur();
  });

  els.zoomOut.addEventListener('click', () => {
    zoomBy(1 / 1.2);
    els.zoomOut.blur();
  });
  els.zoomIn.addEventListener('click', () => {
    zoomBy(1.2);
    els.zoomIn.blur();
  });
  els.zoomLabel.addEventListener('click', () => {
    resetZoomTo100();
    els.zoomLabel.blur();
  });
  els.fitBtn.addEventListener('click', () => {
    fitAll();
    els.fitBtn.blur();
  });

  els.searchBtn.addEventListener('click', () => {
    if (state.search.open) closeSearch();
    else openSearch();
    els.searchBtn.blur();
  });

  els.exportBtn.addEventListener('click', () => {
    exportCanvas().catch(() => {});
    els.exportBtn.blur();
  });

  els.importBtn.addEventListener('click', () => {
    els.fileInput.value = '';
    els.fileInput.click();
    els.importBtn.blur();
  });

  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files && els.fileInput.files[0];
    handleFile(file);
  });

  els.helpBtn.addEventListener('click', () => {
    toggleHelp();
    els.helpBtn.blur();
  });
  els.helpClose.addEventListener('click', () => closeHelp());

  els.emptyNew.addEventListener('click', () => {
    openNewPage(state.info.startUrl, { width: 800, height: 700 });
  });
  els.emptyImport.addEventListener('click', () => {
    els.fileInput.value = '';
    els.fileInput.click();
  });

  els.searchClose.addEventListener('click', () => closeSearch());

  els.searchInput.addEventListener('input', () => {
    clearTimeout(state.search.timer);
    const value = els.searchInput.value;
    state.search.timer = setTimeout(() => runSearch(value), 180);
  });

  els.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const results = state.search.results || [];
      if (results.length) gotoResult(Math.max(0, state.search.activeIndex));
      else runSearch(els.searchInput.value);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const results = state.search.results || [];
      if (!results.length) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      state.search.activeIndex = (state.search.activeIndex + delta + results.length) % results.length;
      renderSearchResults();
      els.searchResults.querySelector('.result.active')?.scrollIntoView({ block: 'nearest' });
    }
  });

  $('#jsoncanvas-link')?.addEventListener('click', (event) => {
    event.preventDefault();
    api.openExternal('https://jsoncanvas.org').catch(() => {});
  });

  // External links inside the help panel shouldn't navigate the shell.
  els.help.addEventListener('click', (event) => {
    const a = event.target.closest('a');
    if (a && /^https?:/i.test(a.href)) {
      event.preventDefault();
      api.openExternal(a.href).catch(() => {});
    }
  });
}

function wireCanvas() {
  els.canvas.addEventListener('mousedown', onCanvasMouseDown);
  window.addEventListener('mousemove', onWindowMouseMove);
  window.addEventListener('mouseup', onWindowMouseUp);
  els.canvas.addEventListener('wheel', onWheel, { passive: false });

  // Drag a JSON Canvas file (or a link) onto the canvas.
  els.canvas.addEventListener('dragover', (event) => {
    const types = Array.from(event.dataTransfer?.types || []);
    if (!types.includes('Files') && !types.includes('text/uri-list')) return;
    event.preventDefault();
    els.dropVeil.hidden = false;
    els.dropVeil.firstElementChild.textContent = types.includes('Files') ? 'Drop the JSON Canvas here to import it' : 'Drop the link here to open it on the canvas';
  });
  els.canvas.addEventListener('dragleave', (event) => {
    if (event.target === els.canvas) els.dropVeil.hidden = true;
  });
  els.canvas.addEventListener('drop', async (event) => {
    event.preventDefault();
    els.dropVeil.hidden = true;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      await handleFile(file);
      return;
    }
    const uri = event.dataTransfer?.getData('text/uri-list') || event.dataTransfer?.getData('text/plain') || '';
    const url = uri.split(/\r?\n/).find((line) => /^https?:\/\//i.test(line.trim()));
    if (url) {
      const normalized = normalizeUrl(url.trim());
      if (normalized) {
        const rect = els.canvas.getBoundingClientRect();
        const world = state.model.screenToWorld(event.clientX - rect.left, event.clientY - rect.top);
        state.model.openAtCenter({ url: normalized, cx: world.x, cy: world.y, width: 560, height: 420 });
        render();
        scheduleSave();
      }
    }
  });
}

function wireKeyboard() {
  window.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    const mod = event.metaKey || event.ctrlKey;

    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      if (state.search.open) {
        els.searchInput.focus();
        els.searchInput.select();
      } else {
        openSearch();
      }
      return;
    }
    if (typing) return;

    if (event.key === 'Escape') {
      if (state.helpOpen) {
        closeHelp();
        event.preventDefault();
      } else if (state.search.open) {
        closeSearch();
        event.preventDefault();
      } else if (state.model.focusId) {
        exitFocus();
        event.preventDefault();
      } else if (state.model.selectedId) {
        state.model.select(null);
        render();
        event.preventDefault();
      }
      return;
    }

    if (event.key === ' ' || event.code === 'Space') {
      event.preventDefault();
      if (event.repeat) return;
      if (state.model.focusId) exitFocus();
      else if (state.model.selectedId) enterFocus(state.model.selectedId);
      else showToast('Select a page first (click its title bar), then press Space to focus it.', 2400);
      return;
    }

    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomBy(1.2);
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      zoomBy(1 / 1.2);
      return;
    }
    if (event.key === '0') {
      event.preventDefault();
      resetZoomTo100();
      return;
    }
    if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      fitAll();
      return;
    }
    if (event.key.toLowerCase() === 'n') {
      event.preventDefault();
      openNewPage(state.info.startUrl, { width: 800, height: 700 });
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (state.model.selectedId) {
        event.preventDefault();
        closePage(state.model.selectedId);
      }
      return;
    }
    if (event.key === '?') {
      event.preventDefault();
      toggleHelp();
    }
  });
}

// Ctrl/Cmd + wheel over a live page zooms the canvas around that page.
function zoomCanvasFromPage(page, deltaY) {
  if (state.model.focusId) return;
  const { w, h } = canvasSize();
  const screen = state.model.worldToScreen(page.x + page.width / 2, page.y + page.height / 2);
  const ax = clamp(screen.x, 0, w);
  const ay = clamp(screen.y, 0, h);
  state.model.zoomAt(Math.exp(-deltaY * 0.0022), ax, ay);
  render();
  scheduleSave();
}

function onGuestOpenLink(payload) {
  if (!payload || !payload.url) return;
  const pageId = state.guests.get(payload.guestId);
  state.lastGuestOpen = { ...payload, mappedPageId: pageId || null };
  if (pageId && state.model.getPage(pageId)) {
    openLinkFromPage(pageId, payload.url);
  } else if (state.model.selectedId) {
    openLinkFromPage(state.model.selectedId, payload.url);
  } else {
    openNewPage(payload.url);
  }
}

// ---------------------------------------------------------------- boot

async function init() {
  state.info = await api.info();

  let restored = null;
  try {
    const saved = await api.loadState();
    if (saved) {
      const parsed = CanvasModel.fromJSONCanvas(saved);
      if (parsed.pages.length) restored = parsed;
    }
  } catch (err) {
    console.warn('Warren: could not restore saved canvas —', err);
  }

  if (restored) {
    state.model.replaceWith(restored);
  } else {
    const { w, h } = canvasSize();
    state.model.openAtCenter({
      url: state.info.startUrl,
      cx: w / 2,
      cy: h / 2,
      width: Math.min(800, Math.max(560, w - 360)),
      height: Math.min(700, Math.max(420, h - 160)),
      title: 'Warren — start here',
    });
  }

  wireToolbar();
  wireCanvas();
  wireKeyboard();
  api.onGuestOpenLink(onGuestOpenLink);

  // Keep layout sane if the window is resized (focus mode uses viewport size).
  window.addEventListener('resize', () => render());
  window.addEventListener('beforeunload', () => {
    clearTimeout(state.saveTimer);
  });

  render();

  window.__warren = {
    ready: true,
    model: state.model,
    state,
    actions: {
      openNewPage,
      openLinkFromPage,
      importCanvasText,
      exportCanvas,
      enterFocus,
      exitFocus,
      toggleFocus,
      selectPage,
      closePage,
      centerOnPage,
      fitAll,
      zoomBy,
      resetZoomTo100,
      openSearch,
      closeSearch,
      runSearch,
      gotoResult,
      reloadPage,
      saveNow,
      render,
    },
  };
}

init().catch((err) => {
  console.error('Warren failed to start:', err);
  document.documentElement.dataset.error = String(err && err.message ? err.message : err);
});
