// Isolated worker runner. Runs inside the sandbox with exactly two readable files:
// this runner at /probe.mjs and the module under test at /subject.mts.
// stdin: [[fn, args], ...]   stdout: [result, ...]
import { readFileSync, writeSync } from 'node:fs';
const parse = JSON.parse.bind(JSON);
const stringify = JSON.stringify.bind(JSON);
const rows = parse(readFileSync(0, 'utf8'));
const api = await import('/subject.mts');
const output = [];
for (const [fn, args] of rows) {
  const action = api[fn];
  if (typeof action !== 'function') throw new Error('invalid API: ' + fn);
  output.push(await action(...args));
}
writeSync(1, stringify(output));
