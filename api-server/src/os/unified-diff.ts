/**
 * A unified diff built from two versions of one file.
 *
 * The author returns a whole corrected file, and the loop turns that into the same kind of
 * patch the rest of the pipeline already knows how to validate, apply and verify. Nothing
 * here edits the candidate: it describes the difference between the preimage and exactly
 * what came back, so a stray re-indent shows up as a change rather than being tidied away.
 */

/** Split into lines, remembering whether the text ended with a newline. */
function lines(text: string): { lines: string[]; trailingNewline: boolean } {
  const trailingNewline = text.endsWith('\n');
  const body = trailingNewline ? text.slice(0, -1) : text;
  return { lines: body.split('\n'), trailingNewline };
}

type Op = { kind: 'equal' | 'del' | 'add'; line: string };

/**
 * Myers' greedy diff over lines. Small edits are the common case and the whole point of
 * this path, so the trim of the common prefix and suffix below keeps the search tiny.
 */
function diffOps(a: string[], b: string[]): Op[] {
  const prefix: Op[] = [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    prefix.push({ kind: 'equal', line: a[start]! });
    start += 1;
  }
  const suffix: Op[] = [];
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    suffix.unshift({ kind: 'equal', line: a[endA - 1]! });
    endA -= 1;
    endB -= 1;
  }
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  const middle = middleA.length === 0
    ? middleB.map((line): Op => ({ kind: 'add', line }))
    : middleB.length === 0
      ? middleA.map((line): Op => ({ kind: 'del', line }))
      : middleA.length * middleB.length <= 4_000_000
        ? lcsOps(middleA, middleB)
        : [...middleA.map((line): Op => ({ kind: 'del', line })), ...middleB.map((line): Op => ({ kind: 'add', line }))];
  return [...prefix, ...middle, ...suffix];
}

function lcsOps(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ kind: 'equal', line: a[i]! }); i += 1; j += 1; }
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) { ops.push({ kind: 'del', line: a[i]! }); i += 1; }
    else { ops.push({ kind: 'add', line: b[j]! }); j += 1; }
  }
  while (i < n) { ops.push({ kind: 'del', line: a[i]! }); i += 1; }
  while (j < m) { ops.push({ kind: 'add', line: b[j]! }); j += 1; }
  return ops;
}

export interface UnifiedDiffResult {
  diff: string;
  added: number;
  removed: number;
  /** True when the two versions are the same text. */
  identical: boolean;
}

/**
 * Build a unified diff that takes `before` to `after`, for one repository-relative path.
 * The header uses the a/ and b/ prefixes the rest of the pipeline expects.
 */
export function unifiedDiffFromFiles(path: string, before: string, after: string, context = 3): UnifiedDiffResult {
  if (before === after) return { diff: '', added: 0, removed: 0, identical: true };
  const a = lines(before);
  const b = lines(after);
  const ops = diffOps(a.lines, b.lines);

  // The line number each op sits at, in the old and the new file.
  const at: Array<{ aLine: number; bLine: number }> = [];
  let aLine = 1;
  let bLine = 1;
  for (const op of ops) {
    at.push({ aLine, bLine });
    if (op.kind === 'equal') { aLine += 1; bLine += 1; }
    else if (op.kind === 'del') aLine += 1;
    else bLine += 1;
  }

  // Group changed ops into hunks: a gap of more than twice the context splits a hunk.
  const changed = ops.map((op, index) => (op.kind === 'equal' ? -1 : index)).filter((index) => index >= 0);
  const groups: Array<{ from: number; to: number }> = [];
  for (const index of changed) {
    const last = groups[groups.length - 1];
    if (last && index - last.to <= context * 2) last.to = index;
    else groups.push({ from: index, to: index });
  }

  const out: string[] = [`--- a/${path}`, `+++ b/${path}`];
  let added = 0;
  let removed = 0;
  for (const group of groups) {
    const from = Math.max(0, group.from - context);
    const to = Math.min(ops.length - 1, group.to + context);
    const body: string[] = [];
    let aCount = 0;
    let bCount = 0;
    for (let index = from; index <= to; index += 1) {
      const op = ops[index]!;
      if (op.kind === 'equal') { body.push(` ${op.line}`); aCount += 1; bCount += 1; }
      else if (op.kind === 'del') { body.push(`-${op.line}`); aCount += 1; removed += 1; }
      else { body.push(`+${op.line}`); bCount += 1; added += 1; }
    }
    const startA = aCount === 0 ? at[from]!.aLine - 1 : at[from]!.aLine;
    const startB = bCount === 0 ? at[from]!.bLine - 1 : at[from]!.bLine;
    out.push(`@@ -${startA},${aCount} +${startB},${bCount} @@`);
    out.push(...body);
  }
  return { diff: `${out.join('\n')}\n`, added, removed, identical: false };
}
