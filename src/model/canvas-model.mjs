// Warren — pure canvas model.
// No DOM, no Electron: shared by the renderer, the tests and the E2E driver.
// A canvas is a list of live pages placed on an infinite plane, plus a viewport.
// Export/import follows the JSON Canvas 1.0 spec (https://jsoncanvas.org/spec/1.0/):
// every page becomes a `link` node with integer x/y/width/height; `edges` is kept
// (empty) for spec completeness; an extra top-level `warren` object carries our
// viewport so a shared canvas reopens exactly where the author left it.

export const MIN_PAGE_WIDTH = 260;
export const MIN_PAGE_HEIGHT = 180;
export const DEFAULT_PAGE_WIDTH = 560;
export const DEFAULT_PAGE_HEIGHT = 400;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
export const PAGE_GAP = 48;
export const COLLISION_PAD = 24;

let idSeq = 0;

export function newId(prefix = 'page') {
  idSeq += 1;
  const rand = globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
    ? globalThis.crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${idSeq.toString(36)}-${rand}`;
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const num = (n, fallback) => (Number.isFinite(Number(n)) ? Number(n) : fallback);
const round = (n) => Math.round(n);

/**
 * Turn whatever a person pasted into a URL we are willing to load.
 * - leaves http(s)/file URLs alone
 * - adds https:// to bare domains and http:// to localhost / IP hosts
 * - sends anything else (including spaces) to DuckDuckGo
 * - refuses script-ish schemes (javascript:, data:, etc.)
 */
export function normalizeUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) return null;
  if (/^(https?|file):\/\//i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^\s:]+:\d+(\/|$)/.test(s)) return null; // javascript:, data:, mailto:, about: ...
  if (/^localhost(:\d+)?(\/|$)/i.test(s) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(s)) return `http://${s}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s)) return `https://${s}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(s)}`;
}

export function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return 'start page';
    return u.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function rectsOverlap(a, b, padding = 0) {
  return (
    a.x < b.x + b.width + padding &&
    a.x + a.width + padding > b.x &&
    a.y < b.y + b.height + padding &&
    a.y + a.height + padding > b.y
  );
}

export class CanvasModel {
  constructor({ pages = [], viewport = {}, selectedId = null, focusId = null } = {}) {
    this.pages = [];
    this.viewport = { x: 0, y: 0, zoom: 1 };
    this.selectedId = null;
    this.focusId = null;
    for (const p of pages) this._pushPage(p);
    this.setViewport(viewport);
    this.select(selectedId);
    if (focusId && this.getPage(focusId)) this.focusId = focusId;
  }

  // ---- pages -------------------------------------------------------------

  getPage(id) {
    return this.pages.find((p) => p.id === id) || null;
  }

  _makePage(opts = {}) {
    const url = normalizeUrl(opts.url);
    if (!url) throw new Error(`Not a page URL: ${opts.url}`);
    let id = typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : newId();
    while (this.getPage(id)) id = newId();
    const page = {
      id,
      url,
      title: typeof opts.title === 'string' ? opts.title : '',
      x: round(num(opts.x, 0)),
      y: round(num(opts.y, 0)),
      width: Math.max(MIN_PAGE_WIDTH, round(num(opts.width, DEFAULT_PAGE_WIDTH))),
      height: Math.max(MIN_PAGE_HEIGHT, round(num(opts.height, DEFAULT_PAGE_HEIGHT))),
    };
    if (opts.color) page.color = String(opts.color);
    return page;
  }

  _pushPage(opts) {
    const page = this._makePage(opts);
    this.pages.push(page);
    return page;
  }

  /** Add a page at explicit canvas coordinates. */
  addPage(opts = {}) {
    return this._pushPage(opts);
  }

  removePage(id) {
    const i = this.pages.findIndex((p) => p.id === id);
    if (i === -1) return false;
    this.pages.splice(i, 1);
    if (this.selectedId === id) this.selectedId = null;
    if (this.focusId === id) this.focusId = null;
    return true;
  }

  movePage(id, x, y) {
    const p = this.getPage(id);
    if (!p) return null;
    p.x = round(num(x, p.x));
    p.y = round(num(y, p.y));
    return p;
  }

  resizePage(id, { x, y, width, height } = {}) {
    const p = this.getPage(id);
    if (!p) return null;
    if (Number.isFinite(Number(width))) p.width = Math.max(MIN_PAGE_WIDTH, round(Number(width)));
    if (Number.isFinite(Number(height))) p.height = Math.max(MIN_PAGE_HEIGHT, round(Number(height)));
    if (Number.isFinite(Number(x))) p.x = round(Number(x));
    if (Number.isFinite(Number(y))) p.y = round(Number(y));
    return p;
  }

  select(id) {
    this.selectedId = id && this.getPage(id) ? id : null;
    return this.selectedId;
  }

  // ---- placement ---------------------------------------------------------

  bounds() {
    if (!this.pages.length) return { x: 0, y: 0, width: 0, height: 0 };
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const p of this.pages) {
      x1 = Math.min(x1, p.x);
      y1 = Math.min(y1, p.y);
      x2 = Math.max(x2, p.x + p.width);
      y2 = Math.max(y2, p.y + p.height);
    }
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }

  /** Shift a rect down until it no longer touches any existing page. */
  freeSpotNear(rect, pad = COLLISION_PAD) {
    const r = { ...rect };
    for (let guard = 0; guard < 500; guard++) {
      const hit = this.pages.find((p) => rectsOverlap(r, p, pad));
      if (!hit) break;
      r.y = hit.y + hit.height + pad;
    }
    return { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) };
  }

  /** Where a new page opened from `sourceId` should go: right beside its source. */
  nextTo(sourceId, { width, height, gap = PAGE_GAP } = {}) {
    const src = this.getPage(sourceId);
    if (!src) return null;
    const w = Math.max(MIN_PAGE_WIDTH, round(num(width, src.width)));
    const h = Math.max(MIN_PAGE_HEIGHT, round(num(height, src.height)));
    return this.freeSpotNear({ x: src.x + src.width + gap, y: src.y, width: w, height: h });
  }

  /** Open a page beside its source and select it (the Option-click move). */
  openNextTo(sourceId, opts = {}) {
    const spot = this.nextTo(sourceId, opts);
    if (!spot) return null;
    const page = this._pushPage({ ...opts, ...spot });
    this.selectedId = page.id;
    this.focusId = null;
    return page;
  }

  /** Open a page centred on a world point, cascading if that spot is taken. */
  openAtCenter(opts = {}) {
    const width = Math.max(MIN_PAGE_WIDTH, round(num(opts.width, DEFAULT_PAGE_WIDTH)));
    const height = Math.max(MIN_PAGE_HEIGHT, round(num(opts.height, DEFAULT_PAGE_HEIGHT)));
    const { cx = 0, cy = 0, ...rest } = opts;
    const rect = { x: round(num(cx, 0) - width / 2), y: round(num(cy, 0) - height / 2), width, height };
    for (let guard = 0; guard < 30 && this.pages.some((p) => rectsOverlap(rect, p, 8)); guard++) {
      rect.x += 40;
      rect.y += 40;
    }
    const page = this._pushPage({ ...rest, ...rect });
    this.selectedId = page.id;
    this.focusId = null;
    return page;
  }

  // ---- viewport ----------------------------------------------------------

  setViewport({ x, y, zoom } = {}) {
    const v = this.viewport;
    if (Number.isFinite(Number(x))) v.x = Number(x);
    if (Number.isFinite(Number(y))) v.y = Number(y);
    if (Number.isFinite(Number(zoom))) v.zoom = clamp(Number(zoom), MIN_ZOOM, MAX_ZOOM);
    return v;
  }

  panBy(dx, dy) {
    this.viewport.x += num(dx, 0);
    this.viewport.y += num(dy, 0);
    return this.viewport;
  }

  /** Zoom around a point in viewport pixels (cursor-anchored zoom). */
  zoomAt(factor, anchorX, anchorY) {
    return this.setZoom(this.viewport.zoom * factor, anchorX, anchorY);
  }

  setZoom(zoom, anchorX, anchorY) {
    const v = this.viewport;
    const z = clamp(num(zoom, v.zoom), MIN_ZOOM, MAX_ZOOM);
    const wx = (anchorX - v.x) / v.zoom;
    const wy = (anchorY - v.y) / v.zoom;
    v.x = anchorX - wx * z;
    v.y = anchorY - wy * z;
    v.zoom = z;
    return v;
  }

  /** Zoom and centre so every page is visible. Never zooms past 100%. */
  fit(viewportW, viewportH, padding = 64) {
    if (!this.pages.length || viewportW <= 0 || viewportH <= 0) {
      this.viewport = { x: 0, y: 0, zoom: 1 };
      return this.viewport;
    }
    const b = this.bounds();
    const availW = Math.max(10, viewportW - padding * 2);
    const availH = Math.max(10, viewportH - padding * 2);
    const zoom = clamp(Math.min(availW / b.width, availH / b.height), MIN_ZOOM, 1);
    this.viewport = {
      x: round((viewportW - b.width * zoom) / 2 - b.x * zoom),
      y: round((viewportH - b.height * zoom) / 2 - b.y * zoom),
      zoom,
    };
    return this.viewport;
  }

  /** Put one page in the middle of the viewport, shrunk to fit if needed. */
  centerOn(id, viewportW, viewportH, { padding = 56, maxZoom = 1 } = {}) {
    const p = this.getPage(id);
    if (!p) return this.viewport;
    const zoom = clamp(
      Math.min(maxZoom, (viewportW - padding * 2) / p.width, (viewportH - padding * 2) / p.height),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    this.viewport = {
      zoom,
      x: round(viewportW / 2 - (p.x + p.width / 2) * zoom),
      y: round(viewportH / 2 - (p.y + p.height / 2) * zoom),
    };
    return this.viewport;
  }

  screenToWorld(sx, sy) {
    const v = this.viewport;
    return { x: (sx - v.x) / v.zoom, y: (sy - v.y) / v.zoom };
  }

  worldToScreen(wx, wy) {
    const v = this.viewport;
    return { x: wx * v.zoom + v.x, y: wy * v.zoom + v.y };
  }

  // ---- JSON Canvas export / import ---------------------------------------

  toJSONCanvas() {
    const doc = {
      nodes: this.pages.map((p) => {
        const node = {
          id: p.id,
          type: 'link',
          url: p.url,
          x: round(p.x),
          y: round(p.y),
          width: round(p.width),
          height: round(p.height),
        };
        if (p.color) node.color = p.color;
        return node;
      }),
      edges: [],
      warren: {
        format: 1,
        viewport: { x: this.viewport.x, y: this.viewport.y, zoom: this.viewport.zoom },
      },
    };
    if (this.selectedId) doc.warren.selectedId = this.selectedId;
    const titles = {};
    for (const p of this.pages) if (p.title) titles[p.id] = p.title;
    if (Object.keys(titles).length) doc.warren.titles = titles;
    return doc;
  }

  static fromJSONCanvas(data) {
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch (err) {
        throw new Error(`Not valid JSON: ${err.message}`);
      }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Not a JSON Canvas file: expected an object with a "nodes" array');
    }
    if (data.nodes !== undefined && !Array.isArray(data.nodes)) {
      throw new Error('Invalid JSON Canvas: "nodes" must be an array');
    }
    if (data.edges !== undefined && !Array.isArray(data.edges)) {
      throw new Error('Invalid JSON Canvas: "edges" must be an array');
    }
    const nodes = Array.isArray(data.nodes) ? data.nodes : [];
    const pages = [];
    const seen = new Set();
    let skipped = 0;
    for (const node of nodes) {
      if (!node || typeof node !== 'object' || node.type !== 'link') { skipped++; continue; }
      if (typeof node.url !== 'string' || !node.url.trim()) { skipped++; continue; }
      const url = normalizeUrl(node.url);
      if (!url) { skipped++; continue; }
      if (![node.x, node.y, node.width, node.height].every((n) => Number.isFinite(Number(n)))) { skipped++; continue; }
      let id = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : newId();
      if (seen.has(id)) {
        const base = id;
        let n = 2;
        while (seen.has(`${base}-${n}`)) n++;
        id = `${base}-${n}`;
      }
      seen.add(id);
      const page = {
        id,
        url,
        title: '',
        x: round(num(node.x, 0)),
        y: round(num(node.y, 0)),
        width: Math.max(MIN_PAGE_WIDTH, round(num(node.width, DEFAULT_PAGE_WIDTH))),
        height: Math.max(MIN_PAGE_HEIGHT, round(num(node.height, DEFAULT_PAGE_HEIGHT))),
      };
      if (node.color) page.color = String(node.color);
      pages.push(page);
    }
    if (nodes.length > 0 && pages.length === 0) {
      throw new Error('No link nodes (type "link" with a url) found in this canvas');
    }
    const meta = data.warren && typeof data.warren === 'object' ? data.warren : {};
    const vp = meta.viewport && typeof meta.viewport === 'object' ? meta.viewport : {};
    const titles = meta.titles && typeof meta.titles === 'object' ? meta.titles : {};
    for (const p of pages) {
      if (typeof titles[p.id] === 'string' && titles[p.id]) p.title = titles[p.id];
    }
    const model = new CanvasModel({
      pages,
      viewport: vp,
      selectedId: typeof meta.selectedId === 'string' ? meta.selectedId : null,
    });
    model.skippedNodes = skipped;
    return model;
  }

  /** Swap this model's contents for another model's (used by import). */
  replaceWith(other) {
    this.pages = other.pages.map((p) => ({ ...p }));
    this.viewport = { ...other.viewport };
    this.selectedId = other.selectedId && this.getPage(other.selectedId) ? other.selectedId : null;
    this.focusId = null;
    return this;
  }
}
