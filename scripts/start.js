#!/usr/bin/env node
'use strict';

// Cross-platform launcher for Warren.
// - finds the Electron binary installed by npm
// - adds --no-sandbox automatically when running as root (VPS/CI containers),
//   which Chromium refuses otherwise
// - forwards extra args (e.g. `npm start -- --fresh`) and signals

const { spawn } = require('node:child_process');
const path = require('node:path');

const electron = require('electron'); // resolves to the binary path when required from Node
const root = path.join(__dirname, '..');
const args = ['.', ...process.argv.slice(2)];

if (typeof process.getuid === 'function' && process.getuid() === 0 && !args.includes('--no-sandbox')) {
  args.push('--no-sandbox');
}

const child = spawn(electron, args, { stdio: 'inherit', cwd: root });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

child.on('error', (err) => {
  console.error('Could not launch Electron:', err.message);
  process.exit(1);
});
