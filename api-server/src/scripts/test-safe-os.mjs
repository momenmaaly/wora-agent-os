import { readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const osDir = path.join(apiRoot, 'src/os');
const protectedEvaluators = new Set(['causal-lab.test.ts', 'causal-integration.test.ts', 'causal-representation-lab.test.ts', 'causal-lag-order-lab.test.ts', 'self-improvement.test.ts']);
const files = readdirSync(osDir).filter((name) => /\.test\.(?:ts|mjs)$/u.test(name)).sort();
const excluded = files.filter((name) => protectedEvaluators.has(name));
const selected = files.filter((name) => !protectedEvaluators.has(name)).map((name) => path.join('src/os', name));
if (excluded.length !== protectedEvaluators.size || [...protectedEvaluators].some((name) => !files.includes(name))) {
  console.error(`Safe OS test selection expected exactly ${[...protectedEvaluators].join(', ')}; found ${excluded.join(', ')}`);
  process.exit(2);
}
console.error(`[safe-os-tests] Running ${selected.length} OS test files; excluded only ${excluded.join(', ')} because inspection found they invoke protected causal evaluators.`);
console.error('[safe-os-tests] All five excluded files remain preserved and discoverable via npm run test:protected-causal-evaluators; do not run that command during this mission.');
if (process.argv.includes('--list')) {
  console.log(JSON.stringify({ selected, excluded: excluded.map((name) => path.join('src/os', name)) }, null, 2));
  process.exit(0);
}
const child = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...selected], { cwd: apiRoot, stdio: 'inherit' });
if (child.error) { console.error(child.error); process.exit(1); }
process.exit(child.status ?? 1);
