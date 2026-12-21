import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CanvasModel,
  MIN_PAGE_WIDTH,
  MIN_PAGE_HEIGHT,
  MIN_ZOOM,
  MAX_ZOOM,
  PAGE_GAP,
  normalizeUrl,
  hostOf,
  rectsOverlap,
} from '../src/model/canvas-model.mjs';

const URL_A = 'https://en.wikipedia.org/wiki/Rabbit';
const URL_B = 'https://news.ycombinator.com/';
const URL_C = 'https://developer.mozilla.org/en-US/';

function sample() {
  const m = new CanvasModel();
  const a = m.addPage({ id: 'a', url: URL_A, title: 'Rabbit', x: 100, y: 50, width: 600, height: 420 });
  const b = m.addPage({ id: 'b', url: URL_B, title: 'Hacker News', x: 1400, y: 50, width: 520, height: 380 });
  return { m, a, b };
}

test('normalizeUrl: bare domains, schemes, search, unsafe schemes', () => {
  assert.equal(normalizeUrl('wikipedia.org/wiki/Rabbit'), 'https://wikipedia.org/wiki/Rabbit');
  assert.equal(normalizeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(normalizeUrl('http://localhost:3000/x'), 'http://localhost:3000/x');
  assert.equal(normalizeUrl('localhost:8080'), 'http://localhost:8080');
  assert.equal(normalizeUrl('127.0.0.1:5000/test'), 'http://127.0.0.1:5000/test');
  assert.equal(normalizeUrl('file:///tmp/start.html'), 'file:///tmp/start.html');
  assert.equal(normalizeUrl('rabbit hole history'), 'https://duckduckgo.com/?q=rabbit%20hole%20history');
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('data:text/html,hi'), null);
  assert.equal(normalizeUrl('   '), null);
  assert.equal(normalizeUrl(''), null);
});

test('hostOf: strips www, labels local pages', () => {
  assert.equal(hostOf('https://www.wikipedia.org/wiki/Rabbit'), 'wikipedia.org');
  assert.equal(hostOf('https://news.ycombinator.com/'), 'news.ycombinator.com');
  assert.equal(hostOf('file:///opt/start.html'), 'start page');
  assert.equal(hostOf('not a url'), '');
});

test('addPage stores integer geometry and clamps minimum size', () => {
  const m = new CanvasModel();
  const p = m.addPage({ url: URL_A, x: 10.6, y: -4.2, width: 50, height: 20 });
  assert.equal(p.x, 11);
  assert.equal(p.y, -4);
  assert.equal(p.width, MIN_PAGE_WIDTH);
  assert.equal(p.height, MIN_PAGE_HEIGHT);
  assert.equal(m.pages.length, 1);
  assert.throws(() => m.addPage({ url: 'javascript:alert(1)' }), /Not a page URL/);
});

test('addPage generates unique ids and keeps a supplied id', () => {
  const m = new CanvasModel();
  const a = m.addPage({ id: 'keep', url: URL_A });
  const b = m.addPage({ id: 'keep', url: URL_B });
  const c = m.addPage({ url: URL_C });
  assert.equal(a.id, 'keep');
  assert.notEqual(b.id, 'keep');
  assert.notEqual(c.id, b.id);
  assert.equal(new Set(m.pages.map((p) => p.id)).size, 3);
});

test('movePage moves and rounds; unknown id returns null', () => {
  const { m } = sample();
  m.movePage('a', 130.4, 80.6);
  assert.deepEqual([m.getPage('a').x, m.getPage('a').y], [130, 81]);
  assert.equal(m.movePage('nope', 1, 1), null);
});

test('resizePage enforces minimums; ignores junk values', () => {
  const { m } = sample();
  const p = m.resizePage('a', { width: 10, height: 10 });
  assert.equal(p.width, MIN_PAGE_WIDTH);
  assert.equal(p.height, MIN_PAGE_HEIGHT);
  m.resizePage('a', { width: 777.4, height: 500.5 });
  assert.deepEqual([p.width, p.height], [777, 501]);
  m.resizePage('a', { width: undefined, height: NaN });
  assert.deepEqual([p.width, p.height], [777, 501]);
});

test('removePage clears selection and focus', () => {
  const { m } = sample();
  m.select('a');
  m.focusId = 'a';
  assert.equal(m.removePage('a'), true);
  assert.equal(m.selectedId, null);
  assert.equal(m.focusId, null);
  assert.equal(m.removePage('a'), false);
});

test('nextTo places a page right of its source, same y, with the gap', () => {
  const { m, a } = sample();
  const spot = m.nextTo('a', {});
  assert.equal(spot.x, a.x + a.width + PAGE_GAP);
  assert.equal(spot.y, a.y);
  assert.equal(spot.width, a.width);
  assert.equal(spot.height, a.height);
  assert.equal(m.nextTo('missing'), null);
});

test('nextTo skips over pages already sitting in that spot', () => {
  const { m, a } = sample();
  // Occupy the spot right of `a`.
  const first = m.openNextTo('a', { url: URL_C, width: 520, height: 380 });
  assert.equal(first.x, a.x + a.width + PAGE_GAP);
  // The next one must not overlap anything.
  const spot = m.nextTo('a', { width: 520, height: 380 });
  assert.equal(spot.x, first.x);
  assert.ok(spot.y >= first.y + first.height, 'pushed below the blocker');
  const second = m.openNextTo('a', { url: URL_B, width: 520, height: 380 });
  for (const p of m.pages) {
    if (p.id === second.id) continue;
    assert.equal(rectsOverlap(second, p, 0), false, `second overlaps ${p.id}`);
  }
});

test('nextTo result never overlaps any existing page', () => {
  const { m } = sample();
  for (let i = 0; i < 8; i++) m.openNextTo('a', { url: `https://example.com/${i}`, width: 400, height: 300 });
  const spot = m.nextTo('a', { width: 400, height: 300 });
  assert.equal(m.pages.some((p) => rectsOverlap(spot, p, 0)), false);
});

test('openNextTo opens, selects, clears focus, and keeps source untouched', () => {
  const { m, a } = sample();
  m.focusId = 'b';
  const before = { ...a };
  const p = m.openNextTo('a', { url: URL_C, width: 480, height: 360 });
  assert.equal(p.url, URL_C);
  assert.equal(m.selectedId, p.id);
  assert.equal(m.focusId, null);
  assert.deepEqual(m.getPage('a'), before);
  assert.equal(m.pages.length, 3);
});

test('openAtCenter centres on the point and cascades when occupied', () => {
  const m = new CanvasModel();
  const p1 = m.openAtCenter({ url: URL_A, cx: 500, cy: 400, width: 600, height: 400 });
  assert.deepEqual([p1.x, p1.y], [200, 200]);
  const p2 = m.openAtCenter({ url: URL_B, cx: 500, cy: 400, width: 600, height: 400 });
  assert.ok(p2.x > p1.x && p2.y > p1.y, 'cascaded');
  assert.equal(m.selectedId, p2.id);
});

test('setViewport / panBy clamp zoom and accept partial updates', () => {
  const m = new CanvasModel();
  m.setViewport({ x: 10, y: 20, zoom: 100 });
  assert.deepEqual(m.viewport, { x: 10, y: 20, zoom: MAX_ZOOM });
  m.setViewport({ zoom: 0.0001 });
  assert.equal(m.viewport.zoom, MIN_ZOOM);
  assert.equal(m.viewport.x, 10);
  m.setViewport({ zoom: 1 });
  m.panBy(-5, 15);
  assert.deepEqual(m.viewport, { x: 5, y: 35, zoom: 1 });
  m.setViewport({ zoom: NaN, x: 'nope' });
  assert.deepEqual(m.viewport, { x: 5, y: 35, zoom: 1 });
});

test('zoomAt keeps the world point under the cursor fixed', () => {
  const m = new CanvasModel();
  m.setViewport({ x: 120, y: -40, zoom: 1 });
  const ax = 640, ay = 360;
  const before = m.screenToWorld(ax, ay);
  m.zoomAt(1.5, ax, ay);
  const after = m.screenToWorld(ax, ay);
  assert.ok(Math.abs(before.x - after.x) < 1e-9);
  assert.ok(Math.abs(before.y - after.y) < 1e-9);
  assert.equal(m.viewport.zoom, 1.5);
  // And it clamps at the limits without moving the anchor.
  m.setViewport({ zoom: MAX_ZOOM });
  const w0 = m.screenToWorld(ax, ay);
  m.zoomAt(4, ax, ay);
  assert.equal(m.viewport.zoom, MAX_ZOOM);
  assert.ok(Math.abs(w0.x - m.screenToWorld(ax, ay).x) < 1e-9);
});

test('screenToWorld and worldToScreen are inverses', () => {
  const m = new CanvasModel();
  m.setViewport({ x: 33, y: 77, zoom: 0.6 });
  const w = m.screenToWorld(500, 250);
  const s = m.worldToScreen(w.x, w.y);
  assert.ok(Math.abs(s.x - 500) < 1e-9 && Math.abs(s.y - 250) < 1e-9);
});

test('fit shows every page inside the viewport and centres them', () => {
  const { m } = sample();
  const b = m.bounds();
  const vw = 1440, vh = 840;
  m.fit(vw, vh);
  const v = m.viewport;
  assert.ok(v.zoom > 0 && v.zoom <= 1);
  // All four corners of the page bounds land inside the viewport.
  for (const [wx, wy] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
    const s = m.worldToScreen(wx, wy);
    assert.ok(s.x >= 0 && s.x <= vw, `x ${s.x} in viewport`);
    assert.ok(s.y >= 0 && s.y <= vh, `y ${s.y} in viewport`);
  }
  const c = m.worldToScreen(b.x + b.width / 2, b.y + b.height / 2);
  assert.ok(Math.abs(c.x - vw / 2) < 1.5 && Math.abs(c.y - vh / 2) < 1.5, 'content centred');
});

test('fit: empty canvas resets viewport; fit never magnifies past 100%', () => {
  const m = new CanvasModel();
  m.setViewport({ x: 5, y: 5, zoom: 2 });
  m.fit(1200, 800);
  assert.deepEqual(m.viewport, { x: 0, y: 0, zoom: 1 });
  m.addPage({ url: URL_A, x: 0, y: 0, width: 300, height: 200 });
  m.fit(4000, 3000);
  assert.equal(m.viewport.zoom, 1);
});

test('centerOn targets a page and exits clamped', () => {
  const { m, b } = sample();
  m.centerOn('b', 1440, 840);
  const p = m.getPage('b');
  const s = m.worldToScreen(p.x + p.width / 2, p.y + p.height / 2);
  assert.ok(Math.abs(s.x - 720) < 1.5);
  assert.ok(Math.abs(s.y - 420) < 1.5);
  assert.ok(m.viewport.zoom <= 1);
});

test('toJSONCanvas emits JSON Canvas 1.0 link nodes with integer geometry', () => {
  const { m } = sample();
  m.select('b');
  const doc = m.toJSONCanvas();
  assert.deepEqual(Object.keys(doc).sort(), ['edges', 'nodes', 'warren']);
  assert.deepEqual(doc.edges, []);
  assert.equal(doc.nodes.length, 2);
  for (const n of doc.nodes) {
    assert.equal(n.type, 'link');
    assert.equal(typeof n.id, 'string');
    assert.match(n.url, /^https:\/\//);
    for (const k of ['x', 'y', 'width', 'height']) assert.ok(Number.isInteger(n[k]), `${k} is an integer`);
  }
  assert.deepEqual(doc.nodes.map((n) => n.url), [URL_A, URL_B]);
  assert.equal(doc.warren.viewport.zoom, m.viewport.zoom);
  assert.equal(doc.warren.selectedId, 'b');
  // Must survive a JSON text round trip (what export writes to disk).
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), doc);
});

test('export -> import round-trip restores the exact layout, urls, viewport', () => {
  const { m } = sample();
  m.openNextTo('a', { url: URL_C, width: 470, height: 330 });
  m.movePage('b', 1234, 567);
  m.resizePage('a', { width: 640, height: 480 });
  m.setViewport({ x: -222.5, y: 91.25, zoom: 0.4321 });
  const exported = m.toJSONCanvas();
  const text = JSON.stringify(exported, null, 2);
  const restored = CanvasModel.fromJSONCanvas(text);
  assert.equal(restored.pages.length, m.pages.length);
  assert.deepEqual(restored.pages, m.pages);
  assert.deepEqual(restored.viewport, m.viewport);
  assert.deepEqual(restored.toJSONCanvas(), exported);
  // Importing an exported canvas a second time is stable.
  assert.deepEqual(CanvasModel.fromJSONCanvas(JSON.stringify(restored.toJSONCanvas())).toJSONCanvas(), exported);
});

test('import accepts a plain JSON Canvas from another app (no warren metadata)', () => {
  const foreign = {
    nodes: [
      { id: 'g1', type: 'group', x: 0, y: 0, width: 2000, height: 1000, label: 'Rabbit hole' },
      { id: 'n1', type: 'link', url: 'https://en.wikipedia.org/wiki/Rabbit', x: 40, y: 60, width: 700, height: 500, color: '4' },
      { id: 't1', type: 'text', text: 'notes', x: 800, y: 60, width: 200, height: 100 },
      { id: 'n2', type: 'link', url: 'https://news.ycombinator.com/', x: 820.4, y: 620.6, width: 10, height: 10 },
      { id: 'bad', type: 'link', url: 'javascript:alert(1)', x: 0, y: 0, width: 300, height: 200 },
    ],
    edges: [{ id: 'e1', fromNode: 'n1', toNode: 'n2' }],
  };
  const m = CanvasModel.fromJSONCanvas(JSON.stringify(foreign));
  assert.equal(m.pages.length, 2);
  assert.equal(m.skippedNodes, 3);
  assert.equal(m.pages[0].id, 'n1');
  assert.equal(m.pages[0].color, '4');
  assert.equal(m.pages[0].width, 700);
  assert.equal(m.pages[1].x, 820);
  assert.equal(m.pages[1].y, 621);
  assert.equal(m.pages[1].width, MIN_PAGE_WIDTH);
  assert.equal(m.pages[1].height, MIN_PAGE_HEIGHT);
  assert.deepEqual(m.viewport, { x: 0, y: 0, zoom: 1 });
});

test('import validates malformed input and never half-loads', () => {
  assert.throws(() => CanvasModel.fromJSONCanvas('not json'), /Not valid JSON/);
  assert.throws(() => CanvasModel.fromJSONCanvas('[1,2]'), /expected an object/);
  assert.throws(() => CanvasModel.fromJSONCanvas('{"nodes": {}}'), /"nodes" must be an array/);
  assert.throws(() => CanvasModel.fromJSONCanvas('{"nodes": [], "edges": 5}'), /"edges" must be an array/);
  assert.throws(
    () => CanvasModel.fromJSONCanvas(JSON.stringify({ nodes: [{ id: 'x', type: 'text', text: 'hi', x: 0, y: 0, width: 10, height: 10 }] })),
    /No link nodes/,
  );
  assert.throws(
    () => CanvasModel.fromJSONCanvas(JSON.stringify({ nodes: [{ id: 'x', type: 'link', url: 'https://a.example/', x: 'left', y: 0, width: 100, height: 100 }] })),
    /No link nodes/,
  );
});

test('import de-duplicates colliding node ids', () => {
  const doc = {
    nodes: [
      { id: 'dup', type: 'link', url: URL_A, x: 0, y: 0, width: 400, height: 300 },
      { id: 'dup', type: 'link', url: URL_B, x: 500, y: 0, width: 400, height: 300 },
    ],
  };
  const m = CanvasModel.fromJSONCanvas(doc);
  assert.equal(m.pages.length, 2);
  assert.notEqual(m.pages[0].id, m.pages[1].id);
});

test('empty nodes array imports as an empty canvas', () => {
  const m = CanvasModel.fromJSONCanvas('{"nodes":[],"edges":[]}');
  assert.equal(m.pages.length, 0);
  assert.deepEqual(m.viewport, { x: 0, y: 0, zoom: 1 });
});

test('replaceWith swaps state atomically and clamps selection', () => {
  const { m } = sample();
  m.select('a');
  const other = new CanvasModel({ pages: [{ id: 'x', url: URL_C, x: 5, y: 6, width: 400, height: 300 }], viewport: { x: 1, y: 2, zoom: 0.5 }, selectedId: 'a' });
  m.replaceWith(other);
  assert.deepEqual(m.pages.map((p) => p.id), ['x']);
  assert.deepEqual(m.viewport, { x: 1, y: 2, zoom: 0.5 });
  assert.equal(m.selectedId, null);
  assert.equal(m.focusId, null);
});

test('constructor restores from plain state and clamps zoom', () => {
  const m = new CanvasModel({
    pages: [{ id: 'a', url: URL_A, x: 1, y: 2, width: 500, height: 400 }],
    viewport: { x: 10, y: 20, zoom: 999 },
    selectedId: 'a',
    focusId: 'a',
  });
  assert.equal(m.viewport.zoom, MAX_ZOOM);
  assert.equal(m.selectedId, 'a');
  assert.equal(m.focusId, 'a');
  const missing = new CanvasModel({ pages: [], selectedId: 'ghost', focusId: 'ghost' });
  assert.equal(missing.selectedId, null);
  assert.equal(missing.focusId, null);
});
