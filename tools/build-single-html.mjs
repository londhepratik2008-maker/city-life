// Build a single self-contained CITY-LIFE-standalone.html that runs
// anywhere (double-click / file://, no server, no sibling files):
//   - JS: esbuild bundle of src/main.js (IIFE, minified)
//   - CSS: styles/main.css inlined
//   - Assets: every manifest-referenced image embedded as a data URI in
//     window.__CITYLIFE_ASSET_DATA__ (AssetLoader prefers it when present)
//
// Usage: node tools/build-single-html.mjs [outputPath]
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { ASSET_MANIFEST } from '../src/assets/assetManifest.js';

const outPath = process.argv[2] || 'CITY-LIFE-standalone.html';
const tmpBundle = 'tools/.bundle.tmp.js';

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const mimeFor = (p) => MIME[p.slice(p.lastIndexOf('.')).toLowerCase()] || 'application/octet-stream';

// 1) Bundle JS with esbuild.
execSync(`npx -y esbuild src/main.js --bundle --format=iife --minify --outfile=${tmpBundle}`, { stdio: 'inherit' });
let bundle = fs.readFileSync(tmpBundle, 'utf8');
fs.rmSync(tmpBundle, { force: true });
const scriptClose = bundle.split('</script').length - 1;
if (scriptClose) bundle = bundle.replace(/<\/script/gi, '<\\/script');

// 2) Embed every manifest asset as a data URI.
const paths = new Set();
for (const v of Object.values(ASSET_MANIFEST.textures)) v.forEach((p) => paths.add(p));
for (const v of Object.values(ASSET_MANIFEST.sprites)) {
  if (Array.isArray(v)) v.forEach((p) => paths.add(p));
  else paths.add(v);
}
const dataMap = {};
let rawBytes = 0;
for (const p of paths) {
  const buf = fs.readFileSync(p);
  rawBytes += buf.length;
  dataMap[p] = `data:${mimeFor(p)};base64,${buf.toString('base64')}`;
}
const dataJson = JSON.stringify(dataMap).replace(/</g, '\\u003c');

// 3) Assemble the HTML.
let html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('styles/main.css', 'utf8');
if (css.includes('</style')) throw new Error('CSS unexpectedly contains </style>');
html = html.replace('<link rel="stylesheet" href="styles/main.css" />', `<style>\n${css}\n</style>`);
const scriptTag = '<script type="module" src="src/main.js"></script>';
if (!html.includes(scriptTag)) throw new Error('index.html script tag not found (expected src/main.js module)');
// NOTE: use a replacer FUNCTION — String.replace interprets $&, $', $`
// in the replacement string, and minified JS is full of $-patterns that
// would splice chunks of the surrounding HTML into the bundle.
html = html.replace(
  scriptTag,
  () => `<script>window.__CITYLIFE_ASSET_DATA__ = ${dataJson};</script>\n<script>\n${bundle}\n</script>`,
);
html = html.replace('<title>CITY LIFE — Phase 10</title>', '<title>CITY LIFE — Standalone</title>');

fs.writeFileSync(outPath, html);
const mb = (n) => (n / 1048576).toFixed(2);
console.log(`Wrote ${outPath}: ${mb(html.length)} MB (${paths.size} assets embedded, ${mb(rawBytes)} MB raw; bundle ${mb(bundle.length)} MB${scriptClose ? `; escaped ${scriptClose} </script sequence(s)` : ''})`);
