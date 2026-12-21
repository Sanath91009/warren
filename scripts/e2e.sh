#!/usr/bin/env bash
# End-to-end run of Warren under Xvfb: real Electron, live web pages, real
# input events, screenshots. Two launches share one profile:
#   1. the full tour (pages, Alt-click, move/resize, zoom, focus, search,
#      export -> mutate -> import)
#   2. a relaunch that must restore the autosaved session
# Writes reports/e2e-report.json and reports/screenshots/*.png.
# Exits non-zero if any check fails.
set -euo pipefail

cd "$(dirname "$0")/.."

E2E_TMP="$(mktemp -d /tmp/warren-e2e.XXXXXX)"
trap 'rm -rf "$E2E_TMP"' EXIT

export WARREN_E2E=1
export WARREN_USER_DATA="$E2E_TMP/user-data"
export WARREN_EXPORT_DIR="$E2E_TMP/export"
export WARREN_E2E_OUT="$(pwd)/reports/screenshots"
export WARREN_E2E_REPORT_DIR="$(pwd)/reports"
export ELECTRON_DISABLE_SECURITY_WARNINGS=true

XB_ARGS="-screen 0 1600x1000x24 -nolisten tcp"
NOISE='dbus|DevTools listening|libva error|viz_main_impl|GUEST_VIEW_MANAGER_CALL'

if ! command -v xvfb-run >/dev/null 2>&1; then
  echo "xvfb-run not found; cannot run headless E2E" >&2
  exit 127
fi

rm -rf reports/screenshots reports/export reports/example-export.json reports/e2e-report.json reports/e2e-restore-report.json
mkdir -p reports/screenshots reports

echo "== Warren E2E launch 1/2: full tour =="
set +e
timeout 240 xvfb-run -a -s "$XB_ARGS" ./node_modules/.bin/electron . --no-sandbox >"$E2E_TMP/run1.log" 2>&1
status1=$?
set -e
grep -vE "$NOISE" "$E2E_TMP/run1.log" || true
if [ "$status1" -ne 0 ] || ! grep -q "E2E_RESULT: PASS" "$E2E_TMP/run1.log"; then
  echo "E2E launch 1 failed (exit $status1). Log tail:" >&2
  tail -40 "$E2E_TMP/run1.log" >&2
  exit 1
fi

echo
echo "== Warren E2E launch 2/2: relaunch restores the autosaved session =="
set +e
WARREN_E2E_RESTORE=1 timeout 150 xvfb-run -a -s "$XB_ARGS" ./node_modules/.bin/electron . --no-sandbox >"$E2E_TMP/run2.log" 2>&1
status2=$?
set -e
grep -vE "$NOISE" "$E2E_TMP/run2.log" || true
if [ "$status2" -ne 0 ] || ! grep -q "E2E_RESULT: PASS" "$E2E_TMP/run2.log"; then
  echo "E2E launch 2 failed (exit $status2). Log tail:" >&2
  tail -40 "$E2E_TMP/run2.log" >&2
  exit 1
fi

node - <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const r1 = JSON.parse(fs.readFileSync('reports/e2e-report.json', 'utf8'));
const r2 = JSON.parse(fs.readFileSync('reports/e2e-restore-report.json', 'utf8'));
const shots = fs.readdirSync('reports/screenshots').filter((f) => f.endsWith('.png')).sort().map((f) => path.join('reports/screenshots', f));
const merged = {
  generatedAt: new Date().toISOString(),
  pass: r1.pass && r2.pass,
  checksTotal: r1.checks.length + r2.checks.length,
  checks: [...r1.checks, ...r2.checks],
  screenshots: shots,
  exportFile: fs.existsSync('reports/example-export.json') ? 'reports/example-export.json' : null,
  error: r2.error || r1.error || null,
};
fs.writeFileSync('reports/e2e-report.json', JSON.stringify(merged, null, 2));
console.log(`\nE2E report: pass=${merged.pass} checks=${merged.checksTotal} screenshots=${shots.length}`);
console.log(merged.pass ? 'E2E RESULT: PASS' : 'E2E RESULT: FAIL');
if (!merged.pass) process.exit(1);
NODE
