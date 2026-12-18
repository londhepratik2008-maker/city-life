// Runs every *-test.mjs suite in this folder and reports a summary.
// Used by `npm test`. Each suite exits non-zero on failure.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const suites = fs.readdirSync(dir).filter((f) => f.endsWith('-test.mjs')).sort();
const failed = [];
for (const suite of suites) {
  console.log(`\n=== ${suite} ===`);
  const result = spawnSync(process.execPath, [path.join(dir, suite)], { stdio: 'inherit' });
  if (result.status !== 0) failed.push(suite);
}
console.log(`\n${suites.length - failed.length}/${suites.length} suites passed.`);
if (failed.length) console.log(`FAILED: ${failed.join(', ')}`);
process.exit(failed.length ? 1 : 0);
