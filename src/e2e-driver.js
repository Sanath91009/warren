'use strict';

// In-app E2E driver: launched by `npm run e2e` with WARREN_E2E=1.
// Drives the real Warren UI inside Electron under Xvfb:
//   - opens live pages through the address bar
//   - Alt-clicks a real link inside a real Wikipedia page (guest input events)
//   - drags a card / its resize handle with real mouse events
//   - clicks Fit, the zoom buttons and a ctrl+wheel zoom
//   - enters focus mode with Space, leaves it with Esc sent to the guest page
//   - searches across pages, jumps to a result
//   - exports a JSON Canvas file, mutates the canvas, imports the file back
//     through the real <input type=file> path, and compares the layouts
// Saves screenshots to reports/screenshots and reports/e2e-report.json.

const fs = require('node:fs');
const path = require('node:path');
const { webContents } = require('electron');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = process.env.WARREN_E2E_OUT || path.join(ROOT, 'reports', 'screenshots');
const REPORT_DIR = process.env.WARREN_E2E_REPORT_DIR || path.join(ROOT, 'reports');
const EXPORT_DIR = process.env.WARREN_EXPORT_DIR || path.join(ROOT, 'reports', 'export');

const WIKI_URL = 'https://en.wikipedia.org/wiki/Rabbit';
const HN_URL = 'https://news.ycombinator.com/';
const MDN_URL = 'https://developer.mozilla.org/en-US/';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const checks = [];
const screenshots = [];
let failed = null;

function assert(condition, message) {
  if (!condition) throw new Error(`CHECK FAILED: ${message}`);
  checks.push(message);
  console.log(`CHECK ok - ${message}`);
}

function eq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function exec(win, code) {
  return win.webContents.executeJavaScript(code, true);
}

async function evalJson(win, expr) {
  const text = await exec(win, `(async () => JSON.stringify(await (${expr})))()`);
  return text === undefined ? undefined : JSON.parse(text);
}

async function waitFor(win, expr, timeout = 25000, label = '') {
  const started = Date.now();
  let lastErr = null;
  while (Date.now() - started < timeout) {
    try {
      if (await exec(win, `!!(${expr})`)) return true;
    } catch (err) {
      lastErr = err;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label || expr}${lastErr ? ` (${lastErr.message})` : ''}`);
}

async function shot(win, name) {
  await sleep(350);
  const image = await win.webContents.capturePage();
  const file = path.join(OUT_DIR, `${name}.png`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(file, image.toPNG());
  const size = image.getSize();
  screenshots.push(file);
  console.log(`SHOT ${name} -> ${file} (${size.width}x${size.height})`);
  return file;
}

function sendMouse(win, type, x, y, opts = {}) {
  win.webContents.sendInputEvent({
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: opts.button || 'left',
    clickCount: opts.clickCount === undefined ? 1 : opts.clickCount,
    modifiers: opts.modifiers || [],
  });
}

async function realClick(win, selector) {
  const point = await evalJson(
    win,
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`,
  );
  if (!point) throw new Error(`realClick: no element for ${selector}`);
  sendMouse(win, 'mouseMove', point.x, point.y);
  await sleep(40);
  sendMouse(win, 'mouseDown', point.x, point.y);
  await sleep(40);
  sendMouse(win, 'mouseUp', point.x, point.y);
  await sleep(160);
}

async function drag(win, from, to, steps = 12) {
  sendMouse(win, 'mouseMove', from.x, from.y);
  await sleep(40);
  sendMouse(win, 'mouseDown', from.x, from.y);
  await sleep(50);
  for (let i = 1; i <= steps; i++) {
    await sleep(18);
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    sendMouse(win, 'mouseMove', x, y, { modifiers: ['leftButtonDown'] });
  }
  await sleep(40);
  sendMouse(win, 'mouseUp', to.x, to.y);
  await sleep(220);
}

async function snapshot(win) {
  return evalJson(
    win,
    `(() => {
      const w = window.__warren;
      const c = document.querySelector('#canvas').getBoundingClientRect();
      return {
        pages: w.model.pages,
        viewport: w.model.viewport,
        selectedId: w.model.selectedId,
        focusId: w.model.focusId,
        canvas: w.model.toJSONCanvas(),
        canvasRect: { left: c.left, top: c.top, width: c.width, height: c.height },
        toast: document.querySelector('#toast').textContent,
        zoomLabel: document.querySelector('#zoom-label').textContent,
      };
    })()`,
  );
}

async function pageInfo(win, pageId) {
  return evalJson(
    win,
    `(() => {
      const w = window.__warren;
      const p = w.model.getPage(${JSON.stringify(pageId)});
      const ui = w.state.ui.get(${JSON.stringify(pageId)});
      const el = document.querySelector('.card[data-page-id="${pageId}"]');
      return { page: p, ui: ui ? { ready: ui.ready, loading: ui.loading, error: ui.error, guestId: ui.guestId, canBack: ui.canBack, canFwd: ui.canFwd } : null, hasCard: !!el };
    })()`,
  );
}

async function waitPageLoaded(win, pageId, timeout = 35000) {
  await waitFor(
    win,
    `(() => {
      const w = window.__warren;
      const p = w.model.getPage(${JSON.stringify(pageId)});
      const ui = w.state.ui.get(${JSON.stringify(pageId)});
      return !!(p && ui && ui.ready && !ui.loading && !ui.error && p.title && p.title !== 'Loading…');
    })()`,
    timeout,
    `page ${pageId} loaded`,
  );
  await sleep(350);
}

async function arrange(win, rects, viewport) {
  await exec(
    win,
    `(() => {
      const m = window.__warren.model;
      const rects = ${JSON.stringify(rects)};
      for (const r of rects) {
        if (Number.isFinite(r.x) && Number.isFinite(r.y)) m.movePage(r.id, r.x, r.y);
        if (Number.isFinite(r.width) && Number.isFinite(r.height)) m.resizePage(r.id, { width: r.width, height: r.height });
      }
      ${viewport ? `m.setViewport(${JSON.stringify(viewport)});` : ''}
      window.__warren.actions.render();
    })()`,
  );
  await sleep(160);
}

function worldToWindow(snap, wx, wy) {
  const v = snap.viewport;
  return {
    x: snap.canvasRect.left + v.x + wx * v.zoom,
    y: snap.canvasRect.top + v.y + wy * v.zoom,
  };
}

// Move a guest's pointer to a blank corner so hover previews / tooltips dismiss.
async function parkGuest(win, pageId, x = 4, y = 765) {
  const info = await pageInfo(win, pageId);
  const gid = info.ui && info.ui.guestId;
  if (!Number.isFinite(gid)) return;
  webContents.fromId(gid).sendInputEvent({ type: 'mouseMove', x, y });
  await sleep(150);
}

async function openViaAddressBar(win, text) {
  await exec(
    win,
    `(() => {
      const input = document.querySelector('#address');
      input.value = ${JSON.stringify(text)};
      document.querySelector('#open-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`,
  );
}

async function run({ win }) {
  if (process.env.WARREN_E2E_RESTORE === '1') return runRestore(win);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  try {
    // ------------------------------------------------------------ boot
    await waitFor(win, 'window.__warren && window.__warren.ready', 25000, 'app ready');
    await waitFor(win, `window.__warren.model.pages.length === 1`, 5000, 'initial start page');
    const startId = (await snapshot(win)).pages[0].id;
    await waitPageLoaded(win, startId);
    let snap = await snapshot(win);
    assert(snap.pages.length === 1, 'fresh launch: one start page on the canvas');
    assert(snap.pages[0].url.endsWith('/start.html'), 'fresh launch: the start page is the local demo page');
    assert(snap.pages[0].title === 'Warren — start here', 'start page loads in a live webview with its title');
    await shot(win, '01-first-run-start-page');

    // ------------------------------------------------------------ open live pages via the address bar
    // The start page is selected, so each URL opens beside the selected page.
    await openViaAddressBar(win, 'en.wikipedia.org/wiki/Rabbit');
    await waitFor(win, 'window.__warren.model.pages.length === 2', 5000, 'wikipedia page added');
    snap = await snapshot(win);
    const wikiId = snap.pages[1].id;
    assert(snap.pages[1].x === snap.pages[0].x + snap.pages[0].width + 48, 'address-bar page opens beside the selected page (source.x + width + 48)');
    await waitPageLoaded(win, wikiId);
    snap = await snapshot(win);
    assert(snap.pages[1].url === WIKI_URL, 'Wikipedia URL loads as given');
    assert(/rabbit/i.test(snap.pages[1].title), `live Wikipedia page reports its title (${snap.pages[1].title})`);

    await openViaAddressBar(win, 'news.ycombinator.com');
    await waitFor(win, 'window.__warren.model.pages.length === 3', 5000, 'HN page added');
    snap = await snapshot(win);
    const hnId = snap.pages[2].id;
    await waitPageLoaded(win, hnId);
    snap = await snapshot(win);
    assert(snap.pages[2].url === HN_URL && /Hacker News/i.test(snap.pages[2].title), `live Hacker News loads (${snap.pages[2].title})`);

    await openViaAddressBar(win, 'developer.mozilla.org/en-US/');
    await waitFor(win, 'window.__warren.model.pages.length === 4', 5000, 'MDN page added');
    snap = await snapshot(win);
    const mdnId = snap.pages[3].id;
    await waitPageLoaded(win, mdnId);
    snap = await snapshot(win);
    assert(snap.pages[3].url.startsWith('https://developer.mozilla.org/') && /MDN/i.test(snap.pages[3].title), `live MDN Web Docs loads (${snap.pages[3].title})`);
    assert(snap.pages.every((p) => p.title && p.title !== 'Loading…'), 'all four cards have live titles');

    // Lay the three real pages out as a readable 3-up for the hero screenshot.
    await arrange(
      win,
      [
        { id: startId, x: -824, y: 16, width: 800, height: 700 },
        { id: wikiId, x: 24, y: 16, width: 640, height: 812 },
        { id: hnId, x: 688, y: 16, width: 728, height: 440 },
        { id: mdnId, x: 688, y: 480, width: 728, height: 348 },
      ],
      { x: 0, y: 0, zoom: 1 },
    );
    await exec(win, `window.__warren.actions.selectPage(${JSON.stringify(wikiId)})`);
    await sleep(1200);
    snap = await snapshot(win);
    assert(snap.pages.length === 4, 'four pages live on the canvas');
    const visibleReal = [wikiId, hnId, mdnId].every((id) => {
      const p = snap.pages.find((x) => x.id === id);
      return p.x >= 0 && p.y >= 0 && p.x + p.width <= snap.canvasRect.width && p.y + p.height <= snap.canvasRect.height;
    });
    assert(visibleReal, 'three real pages laid out inside the viewport at 100% zoom');
    await shot(win, '02-live-pages-on-canvas');

    // ------------------------------------------------------------ modifier-click inside a real page
    // Make room to the right of Wikipedia, then Alt-click a real wikilink.
    await arrange(win, [
      { id: hnId, x: 1472, y: 16 },
      { id: mdnId, x: 1472, y: 480 },
    ]);
    await exec(win, `window.__warren.actions.selectPage(${JSON.stringify(wikiId)})`);
    let info = await pageInfo(win, wikiId);
    const wikiGuestId = info.ui.guestId;
    assert(Number.isFinite(wikiGuestId), 'Wikipedia webview exposes its guest webContents id');

    // Control probe: Alt-click a link injected into the off-screen start page.
    // This isolates modifier-click handling on real guest input events.
    info = await pageInfo(win, startId);
    const startGuestId = info.ui.guestId;
    const altProbeScript = `(() => { const a = document.createElement('a'); a.id = '__warren_alt_probe'; a.href = 'https://example.com/?alt-probe'; a.textContent = 'alt probe'; a.style.cssText = 'position:fixed;left:0;top:0;width:120px;height:36px;z-index:2147483647;display:block;background:#fff;color:#000;font-size:11px;opacity:0.02'; document.documentElement.appendChild(a); return true; })()`;
    await exec(win, `document.querySelector('.card[data-page-id="${startId}"] webview').executeJavaScript(${JSON.stringify(altProbeScript)})`);
    const startGuest = webContents.fromId(startGuestId);
    startGuest.sendInputEvent({ type: 'mouseMove', x: 60, y: 18 });
    await sleep(120);
    startGuest.sendInputEvent({ type: 'mouseDown', x: 60, y: 18, button: 'left', clickCount: 1, modifiers: ['alt'] });
    await sleep(70);
    startGuest.sendInputEvent({ type: 'mouseUp', x: 60, y: 18, button: 'left', clickCount: 1, modifiers: ['alt'] });
    let probeAltWorked = true;
    try {
      await waitFor(win, 'window.__warren.model.pages.length === 5', 4000, 'alt-click probe opens a card');
    } catch {
      probeAltWorked = false;
    }
    snap = await snapshot(win);
    const startAfterProbe = snap.pages.find((p) => p.id === startId);
    console.log('ALT PROBE worked=' + probeAltWorked + ' startUrl=' + startAfterProbe.url + ' pages=' + snap.pages.length);
    if (probeAltWorked) {
      const probePage = snap.pages.find((p) => p.url === 'https://example.com/?alt-probe');
      assert(!!probePage, 'Alt+click on a real link opens it in a new card (real input events through the guest preload)');
      const overlaps = snap.pages.some((p) => p.id !== probePage.id && probePage.x < p.x + p.width && probePage.x + probePage.width > p.x && probePage.y < p.y + p.height && probePage.y + probePage.height > p.y);
      assert(!overlaps, 'Alt+clicked card avoids overlapping pages already on the canvas');
      assert(startAfterProbe.url.endsWith('/start.html'), 'Alt+click did not navigate the source page');
      await exec(win, `window.__warren.actions.closePage(${JSON.stringify(probePage.id)})`);
      await waitFor(win, 'window.__warren.model.pages.length === 4', 4000, 'probe card closed');
    }
    await exec(win, `document.querySelector('.card[data-page-id="${startId}"] webview').executeJavaScript("(() => { const a = document.querySelector('#__warren_alt_probe'); if (a) a.remove(); return true; })()")`);
    await sleep(200);

    // Find a real link in the live Wikipedia page (prefer a "Rabbit hole" / "European rabbit" wikilink).
    const findScript = `(() => { try {
      const wanted = ['Rabbit_hole', 'European_rabbit', 'Lagomorpha', 'Domestication'];
      const all = [...document.querySelectorAll('a[href]')];
      const visible = all.filter((a) => !a.closest('sup') && a.getBoundingClientRect().width > 0);
      const inContent = (a) => !!a.closest('#mw-content-text');
      let a = null;
      for (const w of wanted) { a = visible.find((x) => inContent(x) && (x.getAttribute('href') || '').includes(w)); if (a) break; }
      if (!a) { for (const w of wanted) { a = visible.find((x) => (x.getAttribute('href') || '').includes(w)); if (a) break; } }
      if (!a) a = visible.find((x) => inContent(x) && (x.getAttribute('href') || '').includes('/wiki/'));
      if (!a) return null;
      window.__warrenLinkText = (a.textContent || '').trim().slice(0, 60);
      a.scrollIntoView({ block: 'center', behavior: 'instant' });
      return { href: a.href, text: (a.textContent || '').trim().slice(0, 60) };
    } catch (err) { return { error: String((err && err.stack) || err) }; } })()`;
    const link = await evalJson(
      win,
      `document.querySelector('.card[data-page-id="${wikiId}"] webview').executeJavaScript(${JSON.stringify(findScript)})`,
    );
    assert(link && link.href, `found a real link inside the live Wikipedia page ("${link && link.text}" -> ${link && link.href})`);
    await sleep(900); // let scrolling/layout settle before measuring the click point
    const measureScript = `(() => { const a = [...document.querySelectorAll('a[href]')].find((x) => x.href === ${JSON.stringify(link.href)}); if (!a) return null; const r = a.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2; const el = document.elementFromPoint(cx, cy); return { x: cx, y: cy, w: r.width, h: r.height, hitAnchor: !!(el && el.closest && el.closest('a') === a), scrollY: Math.round(window.scrollY) }; })()`;
    const point = await evalJson(
      win,
      `document.querySelector('.card[data-page-id="${wikiId}"] webview').executeJavaScript(${JSON.stringify(measureScript)})`,
    );
    console.log('LINK', JSON.stringify({ ...link, ...point }));
    assert(point && point.hitAnchor && point.x > 0 && point.y > 0, `the link is visible and on top at its measured point (${point && Math.round(point.x)},${point && Math.round(point.y)})`);

    // Real Alt+click delivered to the guest page's webContents.
    const wikiGuest = webContents.fromId(wikiGuestId);
    wikiGuest.sendInputEvent({ type: 'mouseMove', x: Math.round(point.x), y: Math.round(point.y) });
    await sleep(120);
    wikiGuest.sendInputEvent({ type: 'mouseDown', x: Math.round(point.x), y: Math.round(point.y), button: 'left', clickCount: 1, modifiers: ['alt'] });
    await sleep(70);
    wikiGuest.sendInputEvent({ type: 'mouseUp', x: Math.round(point.x), y: Math.round(point.y), button: 'left', clickCount: 1, modifiers: ['alt'] });
    await waitFor(win, 'window.__warren.model.pages.length === 5', 6000, 'modifier-click opens a new card');
    assert(true, 'Alt+click on a real Wikipedia link opens it in a new card (real input events through the guest preload)');
    snap = await snapshot(win);
    const openedId = snap.pages.find((p) => ![startId, wikiId, hnId, mdnId].includes(p.id)).id;
    const srcPage = snap.pages.find((p) => p.id === wikiId);
    const openedPage = snap.pages.find((p) => p.id === openedId);
    assert(openedPage.url === link.href, `Alt-click opened the link's href in a new page (${openedPage.url})`);
    assert(openedPage.x === srcPage.x + srcPage.width + 48 && openedPage.y === srcPage.y, 'Alt-click page opens right beside its source (same y, 48px gap)');
    assert(snap.selectedId === openedId, 'the newly opened page is selected');
    assert(eq(srcPage, { ...srcPage, x: 24, y: 16, width: 640, height: 812 }), 'the source page itself was not moved or resized');
    await waitPageLoaded(win, openedId);
    snap = await snapshot(win);
    const openedTitled = snap.pages.find((p) => p.id === openedId);
    assert(/wikipedia/i.test(openedTitled.title) && openedTitled.url.includes('wikipedia.org/wiki/'), `Alt-clicked page loads live (${openedTitled.title})`);
    // Tidy the source page for the screenshot: back to the top of the article,
    // pointer moved off the link so Wikipedia's hover preview dismisses.
    wikiGuest.sendInputEvent({ type: 'mouseMove', x: 620, y: 24 });
    await exec(win, `document.querySelector('.card[data-page-id="${wikiId}"] webview').executeJavaScript("(() => { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); return true; })()")`);
    await sleep(1100);
    await shot(win, '03-modifier-click-opens-beside-source');

    // target=_blank / window.open from a guest page also lands on the canvas beside its source.
    await exec(win, `window.__warren.actions.selectPage(${JSON.stringify(hnId)})`);
    const probeScript = `(() => {
      const a = document.createElement('a');
      a.id = '__warren_probe';
      a.href = 'https://example.com/';
      a.target = '_blank';
      a.textContent = 'probe';
      a.style.cssText = 'position:fixed;left:0;top:0;width:80px;height:36px;z-index:2147483647;display:block;background:#fff;opacity:0.02;font-size:10px';
      document.documentElement.appendChild(a);
      return true;
    })()`;
    await exec(win, `document.querySelector('.card[data-page-id="${hnId}"] webview').executeJavaScript(${JSON.stringify(probeScript)})`);
    info = await pageInfo(win, hnId);
    const hnGuest = webContents.fromId(info.ui.guestId);
    hnGuest.sendInputEvent({ type: 'mouseMove', x: 40, y: 18 });
    await sleep(120);
    hnGuest.sendInputEvent({ type: 'mouseDown', x: 40, y: 18, button: 'left', clickCount: 1 });
    await sleep(70);
    hnGuest.sendInputEvent({ type: 'mouseUp', x: 40, y: 18, button: 'left', clickCount: 1 });
    await waitFor(win, 'window.__warren.model.pages.length === 6', 10000, 'target=_blank opens a card on the canvas');
    snap = await snapshot(win);
    const popupId = snap.pages.find((p) => ![startId, wikiId, hnId, mdnId, openedId].includes(p.id)).id;
    const popupPage = snap.pages.find((p) => p.id === popupId);
    const hnPage = snap.pages.find((p) => p.id === hnId);
    const guestOpen = await evalJson(win, 'window.__warren.state.lastGuestOpen');
    assert(popupPage.url === 'https://example.com/', 'target=_blank link opens example.com in a canvas card');
    assert(popupPage.x === hnPage.x + hnPage.width + 48 && popupPage.y === hnPage.y, 'target=_blank card opens beside its source page');
    assert(guestOpen && guestOpen.mappedPageId === hnId, 'guest webContents id maps back to the source card');
    await waitPageLoaded(win, popupId);
    snap = await snapshot(win);
    assert(/Example Domain/i.test(snap.pages.find((p) => p.id === popupId).title), 'popup card loads live (Example Domain)');
    await exec(win, `document.querySelector('.card[data-page-id="${hnId}"] webview').executeJavaScript("(() => { const a = document.querySelector('#__warren_probe'); if (a) a.remove(); return true; })()")`);
    await exec(win, `window.__warren.actions.closePage(${JSON.stringify(popupId)})`);
    await waitFor(win, 'window.__warren.model.pages.length === 5', 5000, 'probe card closed');
    await sleep(250);

    // ------------------------------------------------------------ move + resize with real mouse events
    await exec(win, `window.__warren.actions.selectPage(${JSON.stringify(openedId)})`);
    await arrange(win, [{ id: openedId, x: 712, y: 16, width: 640, height: 560 }], { x: 0, y: 0, zoom: 1 });
    await sleep(200);
    snap = await snapshot(win);
    const beforeMove = snap.pages.find((p) => p.id === openedId);
    const headFrom = worldToWindow(snap, beforeMove.x + beforeMove.width / 2, beforeMove.y + 19);
    const headTo = { x: headFrom.x + 40, y: headFrom.y + 180 };
    await drag(win, headFrom, headTo);
    snap = await snapshot(win);
    const afterMove = snap.pages.find((p) => p.id === openedId);
    assert(afterMove.x === 752 && afterMove.y === 196, `dragging the title bar moves the page (712,16 -> ${afterMove.x},${afterMove.y})`);
    assert(afterMove.width === 640 && afterMove.height === 560, 'dragging the title bar does not resize the page');

    // Resize from the bottom-right corner handle: +30px right, +44px down.
    const handleFrom = worldToWindow(snap, afterMove.x + afterMove.width - 4, afterMove.y + afterMove.height - 4);
    const handleTo = { x: handleFrom.x + 30, y: handleFrom.y + 44 };
    await drag(win, handleFrom, handleTo);
    snap = await snapshot(win);
    const afterResize = snap.pages.find((p) => p.id === openedId);
    assert(afterResize.width === 670 && afterResize.height === 604, `dragging the corner handle resizes the page (640x560 -> ${afterResize.width}x${afterResize.height})`);
    assert(afterResize.x === 752 && afterResize.y === 196, 'resizing from the corner keeps the page position');
    assert(afterResize.width >= 260 && afterResize.height >= 180, 'resized page stays above minimum size');
    await waitPageLoaded(win, openedId).catch(() => {});
    await sleep(700);
    await shot(win, '04-moved-and-resized-page');

    // ------------------------------------------------------------ zoomed-out overview
    await arrange(win, [
      { id: startId, x: 0, y: 140, width: 800, height: 700 },
      { id: wikiId, x: 848, y: 0, width: 640, height: 812 },
      { id: openedId, x: 1536, y: 0, width: 640, height: 604 },
      { id: hnId, x: 2224, y: 40, width: 560, height: 420 },
      { id: mdnId, x: 2224, y: 500, width: 560, height: 420 },
    ]);
    await sleep(300);
    await realClick(win, '#fit-btn');
    await sleep(400);
    snap = await snapshot(win);
    const fitZoom = snap.viewport.zoom;
    assert(fitZoom > 0.3 && fitZoom < 0.6, `Fit zooms out to show the whole warren (${Math.round(fitZoom * 100)}%)`);
    const allInside = await evalJson(
      win,
      `(() => { const m = window.__warren.model; const w = document.querySelector('#canvas').clientWidth, h = document.querySelector('#canvas').clientHeight; return m.pages.every((p) => { const a = m.worldToScreen(p.x, p.y), b = m.worldToScreen(p.x + p.width, p.y + p.height); return a.x >= -0.5 && a.y >= -0.5 && b.x <= w + 0.5 && b.y <= h + 0.5; }); })()`,
    );
    assert(allInside, 'Fit places every page fully inside the viewport');
    assert(snap.zoomLabel === `${Math.round(fitZoom * 100)}%`, `toolbar zoom label shows ${snap.zoomLabel}`);
    await sleep(900);
    await shot(win, '05-zoomed-out-overview');

    // zoom controls and ctrl+wheel
    await realClick(win, '#zoom-in');
    const zoomedIn = (await snapshot(win)).viewport.zoom;
    assert(Math.abs(zoomedIn - Math.min(4, fitZoom * 1.2)) < 1e-6, `zoom + button multiplies zoom by 1.2 (${fitZoom.toFixed(3)} -> ${zoomedIn.toFixed(3)})`);
    await realClick(win, '#zoom-label');
    assert((await snapshot(win)).viewport.zoom === 1, 'clicking the zoom label resets to 100%');
    await exec(win, `(() => { const c = document.querySelector('#canvas'); const r = c.getBoundingClientRect(); c.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: r.left + 720, clientY: r.top + 400, bubbles: true, cancelable: true })); })()`);
    await sleep(120);
    const wheeled = (await snapshot(win)).viewport.zoom;
    assert(wheeled > 1.05, `ctrl+wheel zooms at the cursor (100% -> ${Math.round(wheeled * 100)}%)`);
    await realClick(win, '#fit-btn');
    await sleep(300);
    snap = await snapshot(win);
    assert(Math.abs(snap.viewport.zoom - fitZoom) < 1e-9, 'Fit returns to the overview zoom');

    // Ctrl+wheel over a live page zooms the canvas (the guest preload forwards it).
    const wheelInfo = await pageInfo(win, wikiId);
    const wheelGuest = webContents.fromId(wheelInfo.ui.guestId);
    const zoomBeforeGuestWheel = (await snapshot(win)).viewport.zoom;
    wheelGuest.sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: -120, wheelTicksX: 0, wheelTicksY: -1, modifiers: ['control'] });
    await sleep(450);
    const zoomAfterGuestWheel = (await snapshot(win)).viewport.zoom;
    assert(Math.abs(Math.log(zoomAfterGuestWheel / zoomBeforeGuestWheel)) > 0.15, `Ctrl+wheel over a live page zooms the canvas (${Math.round(zoomBeforeGuestWheel * 100)}% -> ${Math.round(zoomAfterGuestWheel * 100)}%)`);
    await parkGuest(win, wikiId);
    await realClick(win, '#fit-btn');
    await sleep(300);

    // ------------------------------------------------------------ focus mode
    // Click Wikipedia's title bar at overview zoom (selects it), then press Space.
    snap = await snapshot(win);
    const wikiOverview = snap.pages.find((p) => p.id === wikiId);
    const headerPoint = worldToWindow(snap, wikiOverview.x + wikiOverview.width / 2, wikiOverview.y + 16);
    sendMouse(win, 'mouseMove', headerPoint.x, headerPoint.y);
    await sleep(50);
    sendMouse(win, 'mouseDown', headerPoint.x, headerPoint.y);
    await sleep(50);
    sendMouse(win, 'mouseUp', headerPoint.x, headerPoint.y);
    await sleep(250);
    snap = await snapshot(win);
    assert(snap.selectedId === wikiId, 'clicking a title bar selects the page at overview zoom');

    const vpBeforeFocus = snap.viewport;
    // Park the pointer over the toolbar so it cannot hover a link when the page resizes into focus mode.
    sendMouse(win, 'mouseMove', 760, 28);
    await sleep(120);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
    await sleep(40);
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
    await waitFor(win, `window.__warren.model.focusId === ${JSON.stringify(wikiId)}`, 4000, 'Space enters focus mode');
    assert(true, 'Space enters focus mode on the selected page');
    await sleep(1200);
    snap = await snapshot(win);
    assert(eq(snap.viewport, vpBeforeFocus), 'focus mode leaves the canvas viewport untouched (so Esc restores it)');
    const focusedRect = await evalJson(
      win,
      `(() => { const el = document.querySelector('.card.focused'); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, availW: document.querySelector('#canvas').clientWidth, availH: document.querySelector('#canvas').clientHeight, away: document.querySelectorAll('.card.away').length }; })()`,
    );
    assert(focusedRect && focusedRect.x === 8 && focusedRect.y === 8 + 56, `focused page fills the canvas (${focusedRect && focusedRect.w}x${focusedRect && focusedRect.h})`);
    assert(focusedRect.w === focusedRect.availW - 16 && focusedRect.h === focusedRect.availH - 16, 'focused page uses the full viewport width and height');
    assert(focusedRect.away === 4, 'the other four pages are hidden while in focus mode');
    const focusPillVisible = await evalJson(win, `!document.querySelector('#focus-pill').hidden`);
    assert(focusPillVisible === true, 'toolbar shows the Focus mode pill while focused');
    await shot(win, '06-focus-mode');

    // Esc inside the guest page (the page has keyboard "focus" in real use) returns to the canvas.
    wikiGuest.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await sleep(40);
    wikiGuest.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor(win, 'window.__warren.model.focusId === null', 4000, 'Esc from the guest leaves focus mode');
    assert(true, 'Esc sent to the focused webview leaves focus mode');
    await sleep(400);
    snap = await snapshot(win);
    assert(eq(snap.viewport, vpBeforeFocus), 'leaving focus mode restores the overview viewport');
    const wikiBack = await evalJson(win, `(() => { const el = document.querySelector('.card[data-page-id="${wikiId}"]'); return { left: el.style.left, top: el.style.top, width: el.style.width, height: el.style.height, focused: el.classList.contains('focused') }; })()`);
    assert(wikiBack.left === '848px' && wikiBack.top === '0px' && wikiBack.width === '640px' && wikiBack.height === '812px' && !wikiBack.focused, 'page returns to its canvas position and size after focus mode');
    const focusPillHidden = await evalJson(win, `document.querySelector('#focus-pill').hidden`);
    assert(focusPillHidden === true, 'Focus mode pill disappears after leaving focus mode');
    // Reload the article (dismisses Wikipedia's hover-preview state left over from resizing in focus mode).
    await exec(win, `window.__warren.actions.reloadPage(${JSON.stringify(wikiId)})`);
    await waitFor(win, `(() => { const ui = window.__warren.state.ui.get(${JSON.stringify(wikiId)}); return ui && ui.ready && !ui.loading && !ui.error; })()`, 20000, 'Wikipedia reloaded after focus mode');
    await parkGuest(win, wikiId);
    await sleep(700);

    // ------------------------------------------------------------ search across open pages
    await realClick(win, '#search-btn');
    await waitFor(win, 'window.__warren.state.search.open === true', 3000, 'search panel opens');
    await exec(win, `(() => { const i = document.querySelector('#search-input'); i.focus(); i.value = 'rabbit'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(win, `(window.__warren.state.search.results || []).length > 0`, 12000, 'search results');
    await sleep(250);
    const results = await evalJson(
      win,
      `window.__warren.state.search.results.map((r) => ({ pageId: r.pageId, title: r.page.title, url: r.page.url, count: r.count, snippet: r.snippet }))`,
    );
    console.log('SEARCH results:', JSON.stringify(results.map((r) => ({ title: r.title, count: r.count }))));
    const wikiResult = results.find((r) => r.pageId === wikiId);
    assert(!!wikiResult && wikiResult.count >= 2, `search finds "rabbit" in the live Wikipedia page (${wikiResult && wikiResult.count} matches)`);
    const startResult = results.find((r) => r.pageId === startId);
    assert(!!startResult && startResult.count >= 1, `search finds "rabbit" in the start page (${startResult && startResult.count} matches)`);
    assert(results.length >= 2, `search covers multiple pages (${results.length} pages matched)`);
    const statusText = await evalJson(win, `document.querySelector('#search-status').textContent`);
    assert(/match/i.test(statusText), `search panel reports match totals ("${statusText}")`);
    await parkGuest(win, wikiId);
    await sleep(700);
    await shot(win, '08-search-across-pages');

    const firstResult = results[0];
    await realClick(win, '#search-results .result');
    await sleep(400);
    snap = await snapshot(win);
    assert(snap.selectedId === firstResult.pageId, 'clicking a result selects that page');
    const searchAfter = await evalJson(win, `({ open: window.__warren.state.search.open, selected: window.__warren.model.selectedId })`);
    assert(searchAfter.open === false && searchAfter.selected === firstResult.pageId, 'clicking a result selects that page and closes the panel');
    const centered = await evalJson(win, `(() => { const m = window.__warren.model; const p = m.getPage(${JSON.stringify(firstResult.pageId)}); const s = m.worldToScreen(p.x + p.width / 2, p.y + p.height / 2); const c = document.querySelector('#canvas'); return { dx: Math.abs(s.x - c.clientWidth / 2), dy: Math.abs(s.y - c.clientHeight / 2) }; })()`);
    assert(centered.dx < 2 && centered.dy < 2, 'jumping to a result centres that page in the viewport');

    // ------------------------------------------------------------ export -> mutate -> import round trip
    await realClick(win, '#fit-btn');
    await sleep(500);
    await waitFor(win, `window.__warren.model.pages.every((p) => { const ui = window.__warren.state.ui.get(p.id); return ui && ui.ready && !ui.loading; })`, 15000, 'all pages loaded before export');
    await parkGuest(win, wikiId);
    await sleep(400);
    const before = await snapshot(win);
    const beforeExport = before.canvas;
    await realClick(win, '#export-btn');
    await waitFor(win, 'window.__warren.state.lastExport && window.__warren.state.lastExport.path', 6000, 'export finished');
    const exported = await evalJson(win, 'window.__warren.state.lastExport');
    console.log('EXPORTED', JSON.stringify(exported));
    assert(fs.existsSync(exported.path), `Export writes a file (${exported.path})`);
    assert(path.resolve(exported.path).startsWith(path.resolve(EXPORT_DIR)), 'export lands in the configured export directory');
    const exportedText = fs.readFileSync(exported.path, 'utf8');
    const exportedDoc = JSON.parse(exportedText);
    assert(eq(exportedDoc, beforeExport), 'exported file equals the canvas model at export time');
    assert(exportedDoc.nodes.length === before.pages.length && exportedDoc.nodes.every((n) => n.type === 'link' && typeof n.url === 'string'), 'export is a JSON Canvas file of link nodes');
    assert(exportedDoc.nodes.every((n) => ['x', 'y', 'width', 'height'].every((k) => Number.isInteger(n[k]))), 'exported node geometry is integer (JSON Canvas 1.0)');
    assert(Array.isArray(exportedDoc.edges) && exportedDoc.edges.length === 0, 'export includes a spec-compliant empty edges array');
    assert(exportedDoc.warren && eq(exportedDoc.warren.viewport, before.viewport), 'export embeds the viewport for exact restore');
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'example-export.json'), JSON.stringify(exportedDoc, null, 2));

    // Mutate the canvas: close a page, move/resize another, scramble the viewport.
    await exec(
      win,
      `(() => {
        const w = window.__warren;
        w.actions.closePage(${JSON.stringify(hnId)});
        w.model.movePage(${JSON.stringify(mdnId)}, 40, 900);
        w.model.resizePage(${JSON.stringify(wikiId)}, { width: 420, height: 300 });
        w.model.setViewport({ x: -420, y: -260, zoom: 0.77 });
        w.actions.render();
      })()`,
    );
    await sleep(300);
    const mutated = await snapshot(win);
    assert(mutated.pages.length === 4 && mutated.pages.find((p) => p.id === hnId) === undefined, 'canvas mutated before import (one page closed)');
    assert(!eq(mutated.canvas, beforeExport), 'canvas layout differs from the exported layout before import');

    const importText = fs.readFileSync(exported.path, 'utf8');
    await exec(
      win,
      `(() => {
        const dt = new DataTransfer();
        dt.items.add(new File([${JSON.stringify(importText)}], 'rabbit-hole.json', { type: 'application/json' }));
        const input = document.querySelector('#file-input');
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`,
    );
    await waitFor(win, `window.__warren.model.pages.length === ${before.pages.length}`, 6000, 'import restores page count');
    await sleep(250);
    snap = await snapshot(win);
    assert(eq(snap.pages, before.pages), 'import restores every page id, url, title, position and size exactly');
    assert(eq(snap.viewport, before.viewport), 'import restores the exported viewport exactly');
    assert(eq(snap.canvas, beforeExport), 'import -> export round-trips to the identical JSON Canvas document');
    const selectedRestored = await evalJson(win, `window.__warren.model.selectedId`);
    assert(selectedRestored === before.selectedId, 'import restores the selected page');
    await waitFor(win, `window.__warren.model.pages.every((p) => { const ui = window.__warren.state.ui.get(p.id); return ui && ui.ready && !ui.loading && !ui.error; })`, 25000, 'all imported pages reloaded');
    await sleep(1200);
    await shot(win, '07-export-import-restored');

    // Autosave: the session file in userData matches the restored canvas.
    const appInfo = await evalJson(win, 'window.__warren.state.info');
    let savedOk = false;
    for (let i = 0; i < 20 && !savedOk; i++) {
      await sleep(250);
      try {
        const saved = JSON.parse(fs.readFileSync(appInfo.stateFile, 'utf8'));
        savedOk = eq(saved.nodes, (await snapshot(win)).canvas.nodes);
      } catch {
        savedOk = false;
      }
    }
    assert(savedOk, `autosave writes the session to ${appInfo.stateFile}`);

    // Session restore would use the same parser; check it round-trips the saved file.
    const savedDoc = JSON.parse(fs.readFileSync(appInfo.stateFile, 'utf8'));
    assert(eq(savedDoc, (await snapshot(win)).canvas), 'saved session document equals the live canvas document');

    console.log(`E2E_ALL_CHECKS_PASSED: ${checks.length} checks`);
  } catch (err) {
    failed = err;
    throw err;
  } finally {
    const report = {
      generatedAt: new Date().toISOString(),
      pass: !failed,
      checks,
      screenshots,
      error: failed ? String(failed.stack || failed.message || failed) : null,
    };
    try {
      fs.mkdirSync(REPORT_DIR, { recursive: true });
      fs.writeFileSync(path.join(REPORT_DIR, 'e2e-report.json'), JSON.stringify(report, null, 2));
    } catch {
      /* ignore */
    }
  }
}

// Second launch with the same userData: verifies the autosaved session restores.
async function runRestore(win) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  try {
    await waitFor(win, 'window.__warren && window.__warren.ready', 25000, 'app ready (restore)');
    await waitFor(win, 'window.__warren.model.pages.length > 0', 6000, 'restored pages');
    const info = await evalJson(win, 'window.__warren.state.info');
    const saved = JSON.parse(fs.readFileSync(info.stateFile, 'utf8'));
    const snap = await snapshot(win);
    assert(snap.pages.length === saved.nodes.length, `relaunch restores all ${saved.nodes.length} pages from the autosaved session`);
    assert(eq(snap.canvas.nodes, saved.nodes), 'relaunch restores every page URL and integer position/size');
    assert(eq(snap.canvas.warren.viewport, saved.warren.viewport), 'relaunch restores the saved viewport');
    await waitFor(win, `window.__warren.model.pages.every((p) => { const ui = window.__warren.state.ui.get(p.id); return ui && ui.ready && !ui.loading && !ui.error; })`, 30000, 'restored pages reloaded');
    await sleep(1600);
    await shot(win, '09-session-restored-after-relaunch');
    console.log(`RESTORE_ALL_CHECKS_PASSED: ${checks.length} checks`);
  } catch (err) {
    failed = err;
    throw err;
  } finally {
    const report = {
      generatedAt: new Date().toISOString(),
      mode: 'restore',
      pass: !failed,
      checks,
      screenshots,
      error: failed ? String(failed.stack || failed.message || failed) : null,
    };
    try {
      fs.writeFileSync(path.join(REPORT_DIR, 'e2e-restore-report.json'), JSON.stringify(report, null, 2));
    } catch {
      /* ignore */
    }
  }
}

module.exports = { run, exec, waitFor, shot, sleep };
