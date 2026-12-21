'use strict';

// Warren — Electron main process.
// Owns the shell window, the on-disk state, JSON Canvas export, and routing
// window.open()/target=_blank from guest pages back into the canvas.

const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const APP_NAME = 'Warren';
app.setName(APP_NAME);

// Chromium refuses to start as root without --no-sandbox (VPS / CI).
if (typeof process.getuid === 'function' && process.getuid() === 0) {
  app.commandLine.appendSwitch('no-sandbox');
}
if (process.env.WARREN_DISABLE_GPU === '1') app.disableHardwareAcceleration();
if (process.env.WARREN_USER_DATA) app.setPath('userData', process.env.WARREN_USER_DATA);

const RENDERER_DIR = path.join(__dirname, 'renderer');
const START_URL = pathToFileURL(path.join(RENDERER_DIR, 'start.html')).href;
const WEBVIEW_PRELOAD_URL = pathToFileURL(path.join(__dirname, 'webview-preload.js')).href;
const STATE_FILE_NAME = 'canvas.json';

let win = null;

function stateFile() {
  return path.join(app.getPath('userData'), STATE_FILE_NAME);
}

function buildMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  const template = [
    {
      label: APP_NAME,
      submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }],
    },
    {
      label: 'Edit',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
    },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: '#0b0d12',
    title: APP_NAME,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(RENDERER_DIR, 'index.html'));

  // The shell itself is never allowed to navigate away from index.html.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  win.on('closed', () => {
    win = null;
  });
  return win;
}

// Every guest page is created as a <webview>. Ask Chromium to notify us when a
// guest wants a new window (target=_blank, window.open) and turn that into a
// new card on the canvas instead.
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return;
  contents.setWindowOpenHandler(({ url }) => {
    if (win && !win.isDestroyed() && /^(https?:|file:)/i.test(url)) {
      win.webContents.send('canvas:guest-open-link', { guestId: contents.id, url });
    }
    return { action: 'deny' };
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// ---- IPC ---------------------------------------------------------------

ipcMain.handle('app:info', () => ({
  name: APP_NAME,
  version: app.getVersion(),
  platform: process.platform,
  startUrl: START_URL,
  webviewPreload: WEBVIEW_PRELOAD_URL,
  stateFile: stateFile(),
  e2e: !!process.env.WARREN_E2E,
}));

ipcMain.handle('canvas:load-state', () => {
  if (process.env.WARREN_FRESH === '1' || process.argv.includes('--fresh')) return null;
  try {
    return fs.readFileSync(stateFile(), 'utf8');
  } catch {
    return null;
  }
});

let saveChain = Promise.resolve();
ipcMain.handle('canvas:save-state', (_event, json) => {
  if (typeof json !== 'string') return false;
  const file = stateFile();
  saveChain = saveChain
    .then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, json, 'utf8');
      await fs.promises.rename(tmp, file);
      return true;
    })
    .catch(() => false);
  return saveChain;
});

ipcMain.handle('canvas:export', async (_event, json, suggestedName) => {
  if (typeof json !== 'string') throw new Error('Nothing to export');
  const dir = process.env.WARREN_EXPORT_DIR || app.getPath('downloads');
  await fs.promises.mkdir(dir, { recursive: true });
  const raw = String(suggestedName || 'warren-canvas.json');
  let name = raw.replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'warren-canvas.json';
  if (!/\.json$/i.test(name)) name += '.json';
  let file = path.join(dir, name);
  if (!process.env.WARREN_EXPORT_DIR && fs.existsSync(file)) {
    const stem = name.replace(/\.json$/i, '');
    let n = 2;
    while (fs.existsSync(path.join(dir, `${stem}-${n}.json`))) n++;
    file = path.join(dir, `${stem}-${n}.json`);
  }
  await fs.promises.writeFile(file, json, 'utf8');
  return { path: file, name: path.basename(file) };
});

ipcMain.handle('shell:open-external', async (_event, url) => {
  if (/^https?:/i.test(String(url))) {
    await shell.openExternal(String(url));
    return true;
  }
  return false;
});

// ---- boot --------------------------------------------------------------

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  if (process.env.WARREN_E2E) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        const { run } = require('./e2e-driver');
        run({ app, win })
          .then(() => {
            console.log('E2E_RESULT: PASS');
          })
          .catch((err) => {
            console.error('E2E_RESULT: FAIL\n', err && err.stack ? err.stack : err);
            process.exitCode = 1;
          })
          .finally(() => {
            setTimeout(() => app.exit(process.exitCode || 0), 250);
          });
      }, 400);
    });
  }
});
