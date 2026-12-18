import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themes } from './dist/themes.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

function luminance(hex) {
  assert.match(hex, /^#[\da-f]{6}$/i);
  const channels = hex.slice(1).match(/../g).map((pair) => {
    const srgb = Number.parseInt(pair, 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

// --- Token sync: build output must match apps/web/src/styles/tokens.css ---
const webTokensPath = resolve(repoRoot, 'apps/web/src/styles/tokens.css');
const webTokens = readFileSync(webTokensPath, 'utf8');
const builtCss = readFileSync(resolve(here, 'dist/tokens.css'), 'utf8');
assert.equal(
  webTokens.trim(),
  builtCss.trim(),
  'apps/web/src/styles/tokens.css has drifted from packages/design-tokens build output; run `npm run build` in packages/design-tokens and copy dist/tokens.css.',
);

// --- WCAG contrast checks ---
let passed = 0;
const failures = [];
for (const [mode, theme] of Object.entries(themes)) {
  function check(foreground, background, minimum) {
    const [low, high] = [foreground, background]
      .map((name) => luminance(theme[`semantic-${name}`]))
      .sort((a, b) => a - b);
    const ratio = (high + 0.05) / (low + 0.05);
    if (ratio >= minimum) {
      passed++;
    } else {
      failures.push(`${mode} ${foreground} on ${background}: ${ratio.toFixed(2)} < ${minimum}`);
    }
  }

  for (const bg of ['surface', 'raised']) {
    for (const text of ['text', 'muted']) check(text, bg, 4.5);
    for (const control of ['border', 'focus', 'action-background']) check(control, bg, 3);
  }
  const backgrounds = Object.keys(theme).filter((name) => /^semantic-.*-background$/.test(name));
  const foregrounds = Object.keys(theme).filter((name) => /^semantic-.*-foreground$/.test(name));
  assert.deepEqual(backgrounds.map((name) => name.replace(/background$/, 'foreground')).sort(), foregrounds.sort());
  for (const name of backgrounds) {
    const pair = name.replace(/^semantic-|-background$/g, '');
    check(`${pair}-foreground`, `${pair}-background`, 4.5);
  }
}
console.log(`${passed}/${passed + failures.length} semantic pairs meet WCAG 2.1 AA.`);
assert.deepEqual(failures, []);

// --- High-contrast theme: WCAG AAA (7:1) for text pairs ---
const highContrast = themes['high-contrast'];
assert.ok(highContrast, 'high-contrast theme must be defined');
for (const bg of ['surface', 'raised']) {
  for (const text of ['text', 'muted']) {
    const ratio = contrastRatio(
      highContrast[`semantic-${text}`],
      highContrast[`semantic-${bg}`],
    );
    assert.ok(
      ratio >= 7,
      `high-contrast ${text} on ${bg}: ${ratio.toFixed(2)} < 7 (WCAG AAA)`,
    );
  }
}

// --- Focus ring contrast against surface-primary and surface-elevated ---
for (const [mode, theme] of Object.entries(themes)) {
  for (const bg of ['surface', 'raised']) {
    const ratio = contrastRatio(theme['semantic-focus'], theme[`semantic-${bg}`]);
    assert.ok(
      ratio >= 3,
      `${mode} focus ring on ${bg}: ${ratio.toFixed(2)} < 3`,
    );
  }
}

// --- Color-blind (deuteranopia/protanopia) separation for chart palette ---
// Categorical analytics colors used by ReasonCodeChart and QuotaGauge.
const chartPalette = [
  themes.light['semantic-info-background'],
  themes.light['semantic-success-background'],
  themes.light['semantic-warning-background'],
  themes.light['semantic-danger-background'],
  themes.light['semantic-paused-background'],
];

// Simulate deuteranopia/protanopia by collapsing red-green channels toward
// a shared luminance-weighted value (Machado-style approximation).
function simulateColorBlindness(hex, type) {
  const [r, g, b] = hex.slice(1).match(/../g).map((p) => Number.parseInt(p, 16));
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  let nr, ng, nb;
  if (type === 'deuteranopia') {
    nr = 0.625 * r + 0.375 * l;
    ng = 0.7 * g + 0.3 * l;
    nb = 0.3 * b + 0.7 * l;
  } else {
    nr = 0.567 * r + 0.433 * l;
    ng = 0.558 * g + 0.442 * l;
    nb = 0.242 * b + 0.758 * l;
  }
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return [clamp(nr), clamp(ng), clamp(nb)];
}

function deltaE(a, b) {
  // CIE76 Delta-E in Lab space.
  const toLab = ([r, g, b]) => {
    const [x, y, z] = [
      (0.4124 * r + 0.3576 * g + 0.1805 * b) / 255,
      (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255,
      (0.0193 * r + 0.1192 * g + 0.9505 * b) / 255,
    ].map((v) => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92));
    const fx = x > 0.008856 ? x ** (1 / 3) : 7.787 * x + 16 / 116;
    const fy = y > 0.008856 ? y ** (1 / 3) : 7.787 * y + 16 / 116;
    const fz = z > 0.008856 ? z ** (1 / 3) : 7.787 * z + 16 / 116;
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  const [l1, a1, b1] = toLab(a);
  const [l2, a2, b2] = toLab(b);
  return Math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2);
}

const MIN_DELTA_E = 10;
for (const type of ['deuteranopia', 'protanopia']) {
  const simulated = chartPalette.map((hex) => simulateColorBlindness(hex, type));
  for (let i = 0; i < simulated.length; i++) {
    for (let j = i + 1; j < simulated.length; j++) {
      const d = deltaE(simulated[i], simulated[j]);
      assert.ok(
        d >= MIN_DELTA_E,
        `${type} chart colors ${i} and ${j} too similar: Delta-E ${d.toFixed(2)} < ${MIN_DELTA_E}`,
      );
    }
  }
}
console.log('Color-blind palette separation checks passed.');
