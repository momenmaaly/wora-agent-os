/**
 * One author call, from a clean environment, with the provider read from the
 * environment and nothing else.
 *
 * The bench needs to point Wora at a backend and get one patch out without the tool
 * registry, a workspace agent or an approval. This is that entry point: it calls the
 * same authorPatch the tool calls, prints the patch, and prints what the call cost in
 * tokens and which model answered, taken from the provider's own usage block.
 *
 * No key is read from anywhere but the environment, and no provider configured is a
 * loud failure: provider_not_configured and exit 1. Nothing here fabricates a diff.
 *
 *   WORA_PLANNER_PROVIDER=openai-compatible WORA_PLANNER_BASE_URL=http://host/v1 \
 *   WORA_PLANNER_MODEL=<model> WORA_PLANNER_API_KEY=... \
 *   npx tsx src/scripts/author-patch.ts --repo-path fixture-parse --test-path test/parse.test.mjs \
 *     --defect "parseCount returns NaN for padded integers" [--failing-output-file /tmp/out.txt] \
 *     [--source-file src/parse.mjs=/tmp/faulty/parse.mjs]
 */
import { readFileSync } from 'node:fs';
import { authorPatch } from '../os/patch-author.js';

function flag(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : null;
}

const repoPath = flag('repo-path');
const testPath = flag('test-path');
const defect = flag('defect');
if (!repoPath || !defect) {
  console.error('usage: author-patch.ts --repo-path <path> --defect <text> [--test-path <path>] [--failing-output-file <path>] [--source-file <path-in-repo>=<file-on-disk>]... [--max-files <n>] [--output file|diff]');
  process.exit(2);
}
const failingOutputFile = flag('failing-output-file');
const maxFiles = Number(flag('max-files') ?? '') || undefined;
// file (default) asks for the whole corrected file and builds the diff here; diff asks the
// model for a unified diff directly. The flag exists so the two can be compared.
const outputFlag = flag('output');
const output = outputFlag === 'diff' ? 'diff' : 'file';

/**
 * The faulty source itself, by value: --source-file <path-in-repo>=<file-on-disk>,
 * repeatable. Read from disk with a cap, and a missing or oversized file is refused
 * by name instead of being sent as an empty or truncated prompt.
 */
const SOURCE_CHAR_LIMIT = 24_000;
const sourceSpecs: string[] = [];
for (let index = 0; index < process.argv.length; index += 1) {
  if (process.argv[index] !== '--source-file') continue;
  const value = process.argv[index + 1];
  if (value && !value.startsWith('--')) sourceSpecs.push(value);
}
const sources = sourceSpecs.map((spec) => {
  const split = spec.indexOf('=');
  if (split <= 0 || split === spec.length - 1) {
    console.error(`--source-file must be <path-in-repo>=<file-on-disk>, got "${spec}"`);
    process.exit(2);
  }
  const repoFile = spec.slice(0, split);
  const diskFile = spec.slice(split + 1);
  let content: string;
  try {
    content = readFileSync(diskFile, 'utf8');
  } catch (error) {
    console.error(`cannot read the faulty source for ${repoFile} at ${diskFile}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (!content.trim()) { console.error(`the faulty source for ${repoFile} is empty`); process.exit(2); }
  if (content.length > SOURCE_CHAR_LIMIT) {
    console.error(`the faulty source for ${repoFile} is ${content.length} characters; the limit is ${SOURCE_CHAR_LIMIT}`);
    process.exit(2);
  }
  return { path: repoFile, content };
});

const result = await authorPatch({
  workspaceId: (process.env['WORA_OS_WORKSPACE_ID'] ?? 'window').trim() || 'window',
  repoPath,
  ...(testPath ? { testPath } : {}),
  defect,
  ...(failingOutputFile ? { failingOutput: readFileSync(failingOutputFile, 'utf8') } : {}),
  ...(maxFiles ? { maxFiles } : {}),
  ...(sources.length > 0 ? { sources } : {}),
  output,
});

// The cost line is what the bench records: the provider's own token counts and the
// model that answered. When the provider reports no usage the author falls back to an
// estimate, and this says which it was.
console.log(`AUTHOR_CALL ${JSON.stringify({
  ok: result.ok, reason: result.reason ?? null, output, provider: result.provider, model: result.model,
  inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
  // The provider's own numbers as they came back, not the author's estimate, so a refusal
  // can be told apart from a call that never produced anything.
  providerUsage: result.replyUsage ?? null,
  usageSource: result.replyUsage && (result.replyUsage.inputTokens || result.replyUsage.outputTokens) ? 'provider' : 'estimated',
  promptHash: result.promptHash,
  validation: result.validation.issues.slice(0, 5),
  // What the model actually returned when it did not return a diff: redacted, capped.
  rawReply: result.rawReply ?? null,
})}`);
if (result.ok) console.log(result.patch);
else if (result.candidate !== undefined) console.log(`AUTHOR_CANDIDATE_CHARS ${result.candidate.length}`);
else process.exitCode = 1;
