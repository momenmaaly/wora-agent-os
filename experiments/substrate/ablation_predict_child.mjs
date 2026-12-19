// Prediction child for the remove/restore schema ablation
// (docs/NATIVE_LEARNING_ABLATION_PREREG.md).
//
// Structural isolation: this process receives only a substrate store
// file and held-out inputs without answers. It imports only the
// substrate store module and Node builtins. It has no path to the
// experience examples the schema was derived from and no mechanism
// to derive a schema itself: if the schema entry is absent from the
// store, it can only fall back to the frozen prior below.
// Usage: node ablation_predict_child.mjs <store-file> <inputs-json>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';

const SCHEMA_KEY = 'schema:native-learning-bilinear';
const FALLBACK_PRIOR = { a: 0, b: 1, c: 1, d: 0 };

function loadStore(path) {
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  if (parsed.format !== 'wora-substrate-file-v1' || typeof parsed.payload !== 'string') {
    throw new Error('not a wora-substrate-file-v1 envelope');
  }
  const checksum = createHash('sha256').update(parsed.payload, 'utf8').digest('hex');
  if (checksum !== parsed.sha256) throw new Error('store file checksum mismatch');
  return SubstrateStore.deserialize(parsed.payload);
}

function readSchema(store) {
  const entry = store.getByKey(SCHEMA_KEY);
  const s = entry?.payload?.schema;
  if (!s || typeof s.a !== 'number' || typeof s.b !== 'number'
    || typeof s.c !== 'number' || typeof s.d !== 'number') return null;
  return { a: s.a, b: s.b, c: s.c, d: s.d };
}

const predict = (schema, x, z) => schema.a * x * z + schema.b * x + schema.c * z + schema.d;

const store = loadStore(process.argv[2]);
const inputs = JSON.parse(readFileSync(process.argv[3], 'utf8'));
if (inputs.some((c) => 'y' in c)) throw new Error('inputs must not contain answers');
const schema = readSchema(store);
const used = schema ?? FALLBACK_PRIOR;
const predictions = inputs.map((c) => (c.kind === 'composition'
  ? predict(used, predict(used, c.x, c.z), c.w)
  : predict(used, c.x, c.z)));
console.log(JSON.stringify({
  schemaPresent: schema !== null,
  schema,
  fallbackUsed: schema === null,
  entryKeys: store.entries().map((e) => e.key),
  predictions,
}));
