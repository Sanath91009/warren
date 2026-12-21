'use strict';

// Preload injected into every guest page on the canvas.
// Job: make modifier-clicks open the link in a new card beside its source,
// tell the shell which card was touched, and let Esc leave focus mode.

const { ipcRenderer } = require('electron');

const IS_MAC = /Macintosh|Mac OS X/i.test(navigator.userAgent || '');
let focusMode = false;

ipcRenderer.on('warren:set-focus', (_event, value) => {
  focusMode = !!value;
});

// Handshake: lets the shell (and E2E) confirm the preload is active in a guest.
window.addEventListener('DOMContentLoaded', () => {
  ipcRenderer.sendToHost('warren:hello');
});

function findAnchor(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const node of path) {
    if (node && node.nodeType === 1 && node.tagName === 'A' && typeof node.href === 'string' && node.href) {
      return node;
    }
  }
  return null;
}

function openInCard(anchor) {
  const href = anchor.href;
  if (!/^(https?:|file:)/i.test(href)) return false;
  ipcRenderer.sendToHost('warren:open-link', { url: href });
  return true;
}

function isNewCardClick(event) {
  if (event.button === 1) return true; // middle click
  if (event.button !== 0) return false;
  if (event.altKey || event.metaKey) return true; // Option/Alt on every OS, Cmd on macOS
  if (event.ctrlKey && !IS_MAC) return true; // Ctrl+click on Linux/Windows
  return false;
}

function swallow(event) {
  event.preventDefault();
  event.stopPropagation();
  if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
}

window.addEventListener(
  'click',
  (event) => {
    if (!isNewCardClick(event)) return;
    const anchor = findAnchor(event);
    if (!anchor) return;
    if (openInCard(anchor)) swallow(event);
  },
  true,
);

window.addEventListener(
  'auxclick',
  (event) => {
    if (event.button !== 1) return;
    const anchor = findAnchor(event);
    if (!anchor) return;
    if (openInCard(anchor)) swallow(event);
  },
  true,
);

// Tell the shell which card the person just touched, so "open beside source"
// and Space-to-focus use the card they are actually looking at.
window.addEventListener(
  'pointerdown',
  () => {
    ipcRenderer.sendToHost('warren:activate');
  },
  true,
);

// Ctrl/Cmd + scroll (and trackpad pinch, which Chromium reports as ctrl+wheel)
// over a page zooms the canvas around that page instead of the page itself.
window.addEventListener(
  'wheel',
  (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    ipcRenderer.sendToHost('warren:zoom', { deltaY: event.deltaY });
    swallow(event);
  },
  { capture: true, passive: false },
);

// In focus mode the page fills the window; Esc hands control back to the canvas.
window.addEventListener(
  'keydown',
  (event) => {
    if (focusMode && event.key === 'Escape') {
      focusMode = false;
      ipcRenderer.sendToHost('warren:exit-focus');
      swallow(event);
    }
  },
  true,
);
