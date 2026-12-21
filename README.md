# Warren

**A browser for going down rabbit holes.** Live web pages live on an infinite canvas instead of in a row of tabs.

[![Overview: a whole rabbit hole on one canvas](reports/screenshots/05-zoomed-out-overview.png)](reports/screenshots/05-zoomed-out-overview.png)

Tabs are a list. A rabbit hole is a map. Warren drops every page you open onto an infinite canvas — Option-click a link and the new page opens **right next to its source**, drag pages around, resize them, zoom out and see the whole warren at once. When you want a normal browser, press **Space** to focus one page full-window.

Everything is a real, live web page (Chromium, via Electron) — not a screenshot, not an iframe.

---

## Why

When you read one article that links to three more, and each of those links to two more, a tab bar turns that trail into a pile of favicons. You forget which page led where. You lose the shape of what you learned.

Warren keeps the shape:

- **Open beside the source.** Alt/Option-click, Ctrl/⌘-click or middle-click a link → a new page opens 48 px to the right of the page it came from (skipping over anything already in the way).
- **Everything is movable and resizable.** Drag a title bar; drag a page's right edge, bottom edge or corner.
- **Zoom out to see it all.** Mouse wheel pans, Ctrl/⌘ + scroll zooms at the cursor, **Fit** frames every page, and **Space** focuses one page for normal reading.
- **Share the map, not the mess.** Export the whole canvas as one JSON Canvas file (an open spec) — drop it on another Warren to restore the exact layout.
- **Search inside every open page at once.** Ctrl/⌘ + F searches the text of all pages on the canvas and jumps to the match.

## See it

| | |
|---|---|
| **1 · First launch** — a start page that explains the whole idea in five seconds. | **2 · Real pages, live on the canvas** — Wikipedia, Hacker News and MDN, all moving as one map. |
| [![First run](reports/screenshots/01-first-run-start-page.png)](reports/screenshots/01-first-run-start-page.png) | [![Live pages](reports/screenshots/02-live-pages-on-canvas.png)](reports/screenshots/02-live-pages-on-canvas.png) |
| **3 · Alt-click a link inside Wikipedia** — "European rabbit" opens beside "Rabbit". | **4 · Moved and resized** — real mouse drags on the title bar and corner handle. |
| [![Modifier click](reports/screenshots/03-modifier-click-opens-beside-source.png)](reports/screenshots/03-modifier-click-opens-beside-source.png) | [![Moved and resized](reports/screenshots/04-moved-and-resized-page.png)](reports/screenshots/04-moved-and-resized-page.png) |
| **5 · Zoomed-out overview** — the whole warren at 47 %. | **6 · Focus mode** — Space on the selected page, normal full-window browsing; Esc returns to the canvas. |
| [![Zoomed out](reports/screenshots/05-zoomed-out-overview.png)](reports/screenshots/05-zoomed-out-overview.png) | [![Focus mode](reports/screenshots/06-focus-mode.png)](reports/screenshots/06-focus-mode.png) |
| **7 · Export → import round trip** — same layout, URLs, titles and viewport restored. | **8 · Search across open pages** — 914 matches for "rabbit" across 3 open pages. |
| [![Import restored](reports/screenshots/07-export-import-restored.png)](reports/screenshots/07-export-import-restored.png) | [![Search](reports/screenshots/08-search-across-pages.png)](reports/screenshots/08-search-across-pages.png) |

**9 · Session restore** — close the app, reopen it: the autosaved canvas comes back exactly: [09-session-restored-after-relaunch.png](reports/screenshots/09-session-restored-after-relaunch.png).

All nine screenshots are produced by `npm run e2e` on a headless Linux box (Xvfb); nothing is mocked.

## Try it in 30 seconds

```bash
git clone https://github.com/Sanath91009/warren.git
cd warren
npm install          # one dev dependency: electron
npm start            # opens the canvas with the start page
```

Then try:

1. In the start page, **Alt-click** (Option-click on macOS) or **Ctrl/⌘-click** *Rabbit — Wikipedia* → it opens in a new card beside the start page.
2. Inside Wikipedia, **Alt-click** any link → another card opens beside its source.
3. **Drag** a title bar; **drag** a card corner; **scroll** the canvas; **Ctrl/⌘ + scroll** to zoom; click **Fit**.
4. Click a title bar and press **Space** → focus mode. Press **Esc** to come back.
5. Click **Export** → a `warren-rabbit-hole-<date>.json` lands in your Downloads folder. Close a page, move another, then click **Import** and pick the file (or drop it on the canvas): the layout comes back.
6. Click **Search**, type a word that appears in two open pages, click a result → the canvas flies to that page and highlights the matches.

On a headless Linux box (like the VPS this was built on):

```bash
npm run start:headless    # wraps `npm start` in xvfb-run
npm run e2e               # full automated tour + screenshots (see below)
```

## Features

- **Infinite canvas** — pan by dragging the background, scrolling, or a trackpad swipe; zoom 5 %–400 % with cursor-anchored zoom.
- **Live embedded pages** — each card is a Chromium `<webview>` (persistent session, real cookies/logins, favicons, titles, back/forward, reload, error state with retry).
- **Open beside the source** — Alt/Option-click, Ctrl/⌘-click, or middle-click any link; `target=_blank` / `window.open()` from a page also opens as a card beside its source. Collision-aware placement keeps cards from stacking.
- **Move, resize, arrange** — drag title bars; drag right/bottom edges or the corner; minimum size enforced; selection ring; double-click a title bar to focus/unfocus.
- **Focus mode** — selected page fills the window (45 px title bar included); other cards hide; the canvas viewport is untouched so exiting restores the overview exactly. Enter with **Space** or the ⤢ button; exit with **Esc** (works from inside the page too), **Space**, or the button.
- **Search across open pages** — Ctrl/⌘ + F; extracts the visible text of every live page (prefers `<main>`/`<article>`), counts matches, shows highlighted snippets, jumps to a result, centres the page and highlights matches in-page.
- **JSON Canvas export / import** — Export writes one `.json` file; Import accepts a file picker or drag-and-drop. Round-trips layout, URLs, titles, selection and viewport exactly.
- **Start page** — a local, offline demo page with real links and a three-step explainer.
- **Session autosave** — the canvas is saved to Electron's `userData/canvas.json` (debounced, atomic rename) and restored on next launch; `--fresh` starts clean.
- **Address bar** — paste a URL or type a bare domain (`wikipedia.org`); anything else becomes a DuckDuckGo search. A typed URL opens beside the selected page (or in the centre if nothing is selected).
- **Drag a link onto the canvas** — drops a new page where you dropped it. Dragging a `.json` file onto the canvas imports it.
- **Small niceties** — favicons, loading bar, friendly error panel with retry, toasts, keyboard shortcuts, help panel (`?`), dark UI with the Inter typeface bundled (works offline).

## Extras over the original (and honest trade-offs)

Warren is an independent, open-source take on the idea of [Canvas Browser](https://canvasbrowser.io) (Show HN, 20 Dec 2026: 448 points, 84 comments). It is not affiliated with it.

| | Canvas Browser (original) | Warren |
|---|---|---|
| Platforms | macOS 15+, Apple silicon only | **Linux, Windows, macOS** (Electron) |
| Source / licence | Closed, free waitlist | **MIT, open source** |
| Share a rabbit hole | — | **Export / import as JSON Canvas** (`jsoncanvas.org`), drag-and-drop |
| Search all open pages | — | **Cross-page search** with counts, snippets, jump-and-highlight |
| First-run explanation | — | **Built-in demo start page** |
| Session memory | — | **Autosave + restore** across launches |
| Stack | Swift app + Rust canvas engine + Chromium | Electron + HTML/CSS/JS + `<webview>` |

The extras the HN thread asked for are the first two rows: **Linux/Windows** and **open source**, plus JSON Canvas sharing and page search.

Where the original is likely better (the acceptable disadvantages):

- **Memory and startup** — a native Swift/Rust shell is lighter than Electron; each live page is a Chromium guest. A canvas with 15+ heavy pages will use real RAM. (Roadmap: hibernate/offload pages that are far from the viewport.)
- **Native fit and finish** — Electron menus, window chrome and trackpad gestures are good but not native macOS-grade; the canvas engine here is CSS transforms, not a bespoke Rust renderer.
- **Ecosystem** — no extensions, no account sync, no mobile; focus mode is "one page full-window inside Warren", not a full browser chrome with tabs.
- **Zoomed pages** — pages are scaled as composited layers rather than re-laid-out at a zoom level; very small zoom can make text unreadable (by design — zoom out to navigate, focus to read).

## Install & run

Requirements: **Node.js 22+** and npm. Everything else comes from `npm install`.

```bash
npm install                 # installs Electron (~290 MB in node_modules)
npm start                   # launch Warren
npm start -- --fresh        # launch ignoring the saved session
npm run start:headless      # Linux without a display: wraps start in xvfb-run
npm test                    # canvas model unit tests (node:test)
npm run e2e                 # full headless E2E: live pages, input events, screenshots
```

Environment variables (all optional):

| Variable | Effect |
|---|---|
| `WARREN_USER_DATA` | Directory for Electron user data, including `canvas.json` (default: Electron's per-user app data dir). Handy for throwaway profiles. |
| `WARREN_FRESH=1` | Ignore the saved session on startup (same as `--fresh`). |
| `WARREN_EXPORT_DIR` | Where **Export** writes files (default: the system Downloads folder). |
| `WARREN_DISABLE_GPU=1` | Disable hardware acceleration (for stubborn VM/GPU setups). |

Notes:

- Running as **root** (containers/CI) needs Chromium's `--no-sandbox`; `npm start` adds it automatically when `getuid() === 0`.
- Under Xvfb there is no window manager, which is fine; a 1600×1000 virtual screen fits the 1440×900 window.
- The session lives at `<userData>/canvas.json`, in the same JSON Canvas format as exports. Deleting it is equivalent to `--fresh`.
- Exports go to `~/Downloads/warren-rabbit-hole-YYYYMMDD-HHmm.json` (or `WARREN_EXPORT_DIR`).

## Keys & mouse

| Input | Action |
|---|---|
| **Alt/Option + click**, **Ctrl/⌘ + click**, **middle-click** a link | Open the link in a new card beside its source (does not navigate the source) |
| Click a link | Browse in the same card |
| Drag a title bar | Move the card |
| Drag right edge / bottom edge / corner | Resize the card |
| Double-click a title bar | Focus / unfocus that card |
| Drag empty canvas · scroll · trackpad pan | Pan the canvas |
| **Ctrl/⌘ + scroll** (over the canvas *or* over a page) | Zoom at the cursor / around that page |
| **+** / **−** / **0** | Zoom in / out / reset to 100 % |
| **F** | Fit every page in view (never zooms past 100 %) |
| **Space** | Focus the selected page; while focused, leave focus mode |
| **Esc** | Close help → close search → leave focus mode (works inside the page too) → deselect |
| **Ctrl/⌘ + F** | Search across all open pages; Enter jumps to the first/best result, ↑/↓ picks a result |
| **N** | New start page card |
| **Delete / Backspace** | Close the selected page |
| **?** | Help panel |
| **Enter** in the address bar | Open URL / search beside the selected page (or in the centre) |
| Drop a `.json` file on the canvas | Import that JSON Canvas |
| Drop a link on the canvas | Open it as a new card where you dropped it |

## Sharing a rabbit hole — JSON Canvas

Export writes a [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) document. Every page is a standard **`link` node** with integer `x`, `y`, `width` and `height` — so the file opens in Obsidian Canvas and any other JSON Canvas app. An example is checked in at [`reports/example-export.json`](reports/example-export.json) (abridged below: one of its five nodes, two of its five titles).

```json
{
  "nodes": [
    {
      "id": "page-2-7879db64",
      "type": "link",
      "url": "https://en.wikipedia.org/wiki/Rabbit",
      "x": 848,
      "y": 0,
      "width": 640,
      "height": 812
    }
  ],
  "edges": [],
  "warren": {
    "format": 1,
    "viewport": { "x": 72, "y": 208, "zoom": 0.46551724137931033 },
    "selectedId": "page-2-7879db64",
    "titles": {
      "page-2-7879db64": "Rabbit - Wikipedia",
      "page-6-00555bbd": "European rabbit - Wikipedia"
    }
  }
}
```

- `nodes` / `edges` follow the spec (`edges` is always present, empty — Warren doesn't draw connectors yet).
- The extra top-level `warren` object is an extension (unknown fields are ignored by other JSON Canvas consumers). It carries the viewport, selection and cached titles so Warren restores a shared map exactly. Without it, a canvas still imports: viewport defaults to 100 % at the origin and titles fill in when pages load.
- **Import** reads any JSON Canvas: `link` nodes become pages; `text`, `file` and `group` nodes are skipped (counted in the toast). Malformed files, non-array `nodes`/`edges`, unsafe URL schemes (`javascript:`, `data:`) and link-less canvases are rejected without touching the open canvas. Sizes are clamped to the 260×180 minimum; duplicate node ids are de-duplicated.
- Local `file://…/start.html` cards in a shared file are remapped to the recipient's own start page.

## How it works

```
src/
  main.js              Electron main: window, menu, IPC, JSON Canvas export to disk,
                       routes guest window.open/target=_blank back to the canvas
  preload.js           contextBridge API for the shell (window.warren)
  webview-preload.js   injected into every guest page: modifier-click → open-beside-source,
                       pointerdown → select card, Esc → exit focus, Ctrl/⌘+wheel → canvas zoom
  renderer/
    index.html         shell markup (toolbar, canvas, search panel, help, empty state)
    styles.css         dark UI; cards are absolutely positioned in #world
    app.js             DOM wiring: cards/<webview>, pan/zoom, drag/resize, focus mode,
                       cross-page search, export/import, autosave
    start.html         local demo start page
    assets/            Inter variable font (SIL OFL)
  model/
    canvas-model.mjs   pure canvas model (no DOM/Electron): pages, viewport, placement,
                       collision avoidance, zoom maths, JSON Canvas import/export
  e2e-driver.js        headless E2E script run inside the app (real input events + checks)
test/
  canvas-model.test.js 26 node:test cases for the model
scripts/
  start.js             cross-platform launcher (auto --no-sandbox as root)
  e2e.sh               two Xvfb launches + merged report
```

Design choices worth knowing:

- **`<webview>` rather than `WebContentsView`.** Cards must scale and move with the canvas zoom. A `<webview>` is a DOM element, so the whole world is one CSS `transform: translate(...) scale(...)` and pages zoom smoothly; `WebContentsView` would need manual bounds maths and cannot scale content. Electron still supports the tag and we harden it: context isolation on, no Node in guests, popups denied and re-routed, shell CSP, navigation locked to `index.html`.
- **The model is pure ESM** (`src/model/canvas-model.mjs`) shared by the renderer, the unit tests and the E2E driver — UI state never owns geometry. Positions are integers so export/import round-trips byte-for-byte.
- **Guest identity** — the shell maps `webview.getWebContentsId()` → page id on `dom-ready`; main attaches `setWindowOpenHandler` to every `webview` webContents and sends the guest id with the URL. Links that want a new window become cards beside the source page.
- **Guest handshake** — the preload sends a `warren:hello` message on `DOMContentLoaded`, so the shell (and E2E) can confirm it is active per page.
- **Autosave** — debounced 500 ms after any change; written to a temp file and renamed atomically.
- **Window size** — 1440×900 default (toolbar 56 px + canvas). Focus mode lays the card out at `8 px` inset in the canvas and hides the rest; the model's geometry is never touched.

## Tests & verification

Everything below was run on the VPS (Linux, headless, Node 22.24, Electron 45.8.2, Xvfb).

### Unit tests — `npm test`

```
# tests 26
# pass 26
# fail 0
```

Covers URL normalisation, page geometry and clamping, unique ids, move/resize, selection/focus cleanup, “next to source” placement (gap, collision skip, no overlap ever), centre placement + cascade, viewport clamping, cursor-anchored zoom invariance, world↔screen inverse, Fit (centring, 100 % cap, empty canvas), `centerOn`, JSON Canvas export shape (link nodes, integer geometry, edges, extension metadata), export→import round-trip equality, importing foreign JSON Canvas files (group/text nodes skipped, tiny sizes clamped, bad URLs dropped), malformed-input rejection, duplicate id handling and `replaceWith`.

### End-to-end — `npm run e2e`

Two real launches under `xvfb-run`, sharing one profile. Real `<webview>` input events are used for the Alt-click, the title-bar drag, the corner resize, the target=`_blank` click, Space and Esc; nothing is stubbed. Result: **76 checks pass**, 9 screenshots, report in [`reports/e2e-report.json`](reports/e2e-report.json), sample export in [`reports/example-export.json`](reports/example-export.json).

Launch 1 (the tour):

- fresh launch shows the start page and its live title; URL loads through the address bar and opens beside the selected page
- live Wikipedia, Hacker News and MDN pages load with real titles; three real pages are laid out inside 1440×844 at 100 %
- **Alt+click** on a real link inside the live Wikipedia page (input events → guest preload → IPC → model) opens "European rabbit" as a new card at `source.x + source.width + 48`, same `y`, selected, source untouched — and the same control test on an injected link checks collision avoidance and that the source did not navigate
- a `target=_blank` link clicked in Hacker News opens `example.com` beside its source and the guest-id mapping is asserted
- **drag** the "European rabbit" title bar +40/+180 → page moves 712,16 → 752,196, size unchanged; **drag** the corner handle +30/+44 → 670×604; canvas viewport untouched (no accidental pan)
- **Fit** → 47 % zoom, every page fully inside the viewport, zoom label matches; zoom + ×1.2; zoom label resets to 100 %; ctrl+wheel on the canvas zooms at the cursor (→ 130 %); Ctrl+wheel over a live page zooms the canvas; Fit returns to 47 %
- click a title bar at 47 % selects the page; **Space** enters focus mode: focused card fills 1424×828, 4 cards hidden, viewport untouched, toolbar shows the Focus mode pill; **Esc sent to the focused webview** leaves focus mode, restores the viewport and the card's exact 640×812 position; pill disappears
- **search** "rabbit": 914 matches across 3 pages (Wikipedia 463, European rabbit 446, start page 5), snippets and status text checked; clicking the first result closes the panel, selects and centres that page (within 2 px)
- **export**: file equals the model at export time, link nodes with integer geometry, empty `edges`, embedded viewport; then close one page, move/resize another, scramble the viewport → **import** through the real `<input type=file>` path with the exported file restores every page's id/url/title/x/y/width/height, the viewport, the selection, and re-exports to the identical document
- autosave writes `<userData>/canvas.json` equal to the live canvas

Launch 2 (relaunch with the same profile): restores all 5 pages, every URL and integer geometry, and the saved viewport from `canvas.json`; screenshot `09-session-restored-after-relaunch.png`.

Screenshots (all 1440×900, `reports/screenshots/`):

| File | Shows |
|---|---|
| `01-first-run-start-page.png` | clean first launch with the demo start page |
| `02-live-pages-on-canvas.png` | Wikipedia, Hacker News and MDN live on the canvas at 100 % |
| `03-modifier-click-opens-beside-source.png` | Alt-clicked link opened beside its source |
| `04-moved-and-resized-page.png` | page after real drag + corner resize |
| `05-zoomed-out-overview.png` | whole warren at 47 % |
| `06-focus-mode.png` | focus mode with the toolbar pill |
| `07-export-import-restored.png` | layout restored after export → import ("Imported 5 pages") |
| `08-search-across-pages.png` | cross-page search results with counts and snippets |
| `09-session-restored-after-relaunch.png` | session restored after quitting and relaunching |

## Cross-platform

The app is a standard Electron app with no native modules: the same source runs on Linux, Windows and macOS.

- Platform-specific code is limited to: the macOS application menu (Linux/Windows use no menu bar), the Cmd-vs-Ctrl modifier rule in `webview-preload.js` (Cmd+click on macOS, Ctrl+click on Windows/Linux; Alt/Option works everywhere), and the root-only `--no-sandbox` switch in the launcher.
- **Verified here:** Linux (headless Xvfb) end-to-end. **Not verified here:** Windows and macOS builds — no Windows or macOS machine was available on the VPS; they are expected to work from source (`npm install && npm start`) but have not been run.
- To make downloadable binaries, use a packager (not installed to keep dependencies lean): e.g. `npx @electron/packager . Warren --platform=linux --arch=x64 --out=dist`, or `electron-builder`. A three-OS GitHub Actions matrix running `npm test && npm run e2e` on Linux plus packaged builds is the natural next step.

## Roadmap

- Draw **edges** between a page and the pages opened from it (JSON Canvas `edges` is already reserved) and export them.
- Hibernate/offload pages far from the viewport to cut memory on big canvases.
- Import browser tabs into a canvas (extension or "open all tabs here" bookmarklet).
- Groups/frames with labels (already importable as JSON Canvas groups would map naturally).
- Optional light theme; per-page "open in system browser".
- Small things: snapshot text for offline reading, export current viewport as PNG, pinned pages.

## Credits

- Inspired by **Canvas Browser** ([canvasbrowser.io](https://canvasbrowser.io)) — a closed-source, macOS-only take on the same idea that hit the front page of Hacker News on 20 Dec 2026. Warren is independent and not affiliated.
- [JSON Canvas](https://jsoncanvas.org) 1.0 spec by Obsidian for the open file format.
- [Inter](https://rsms.me/inter/) typeface (SIL Open Font License, licence in `src/renderer/assets/Inter-LICENSE.txt`).
- Built with [Electron](https://www.electronjs.org/).

## License

[MIT](LICENSE) © 2026 Sanath
