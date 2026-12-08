/**
 * What was wrong with the work, as opposed to what happened to the attempt.
 *
 * The vocabulary is small and closed on purpose: an attempt recorded under
 * "interface-mismatch" in one mission has to be readable by a mission working
 * on a completely different repository, which is the only reason reading prior
 * failures is worth anything. Classification is deterministic from what the
 * attempt reported, and a failure that does not match is recorded as `unknown`
 * rather than guessed into a type.
 *
 * Gate refusals are deliberately not in here. A patch the gate refused is not a
 * defect in the code, and folding it into the defect vocabulary would mix "the
 * model wrote a bad patch" with "the gate blocked a candidate" in the same
 * pass-rate number. Refusals carry a verdict instead (see attempt-ledger.ts).
 *
 * The list grows only when several records cluster under the same raw reason,
 * not one new type per new failure.
 */
export const DEFECT_TYPES = [
  'patch-does-not-apply',
  'interface-mismatch',
  'missing-edge-guard',
  'test-asserts-implementation',
  'runtime-dependency-absent',
  'timeout-under-load',
  'unknown',
] as const;

export type DefectType = (typeof DEFECT_TYPES)[number];

export interface DefectSignals {
  /** Why the attempt failed, exactly as the tool reported it. */
  failureReason?: string | null;
  /** Verdict the mission reached, when it reached one. */
  verdict?: string | null;
}

const RULES: Array<{ type: DefectType; test: (text: string) => boolean }> = [
  {
    // The tool's own wording for a diff that did not land. It is first because it
    // is the most common repair failure and because the complaint quotes source
    // lines, which can otherwise match a rule about the code below it.
    type: 'patch-does-not-apply',
    test: (text) => /patch did not apply|patch does not apply|patch refused|patch failed|malformed (?:hunk|patch)|corrupt patch|rejected hunk|written against content the file does not have/iu.test(text),
  },
  {
    type: 'runtime-dependency-absent',
    test: (text) => /cannot find module|module not found|is not defined|no such file or directory|command not found|missing dependency/iu.test(text),
  },
  {
    type: 'timeout-under-load',
    test: (text) => /timed out|timeout|ETIMEDOUT|exceeded .*budget|took too long/iu.test(text),
  },
  {
    type: 'test-asserts-implementation',
    test: (text) => /asserts the implementation|tests the implementation|spy was not called|mock(ed)? call count/iu.test(text),
  },
  {
    type: 'missing-edge-guard',
    test: (text) => /expected .* to be (null|undefined|empty)|edge case|boundary|out of range|negative (number|index)|empty (string|array)|off by one/iu.test(text),
  },
  {
    type: 'interface-mismatch',
    test: (text) => /is not a function|not assignable|wrong (number of )?arguments|unexpected token|property .* does not exist|type error|TS\d{4}|signature/iu.test(text),
  },
];

export function classifyDefect(signals: DefectSignals): DefectType {
  const text = [signals.failureReason ?? '', signals.verdict ?? ''].join('\n');
  if (!text.trim()) return 'unknown';
  for (const rule of RULES) {
    if (rule.test(text)) return rule.type;
  }
  return 'unknown';
}

/** Raw reasons currently sitting under `unknown`, most frequent first: the case for a new type. */
export function unknownClusters(records: Array<{ defectType: DefectType | null; rawFailureReason: string | null }>): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const record of records) {
    if (record.defectType !== 'unknown' || !record.rawFailureReason) continue;
    const reason = record.rawFailureReason.trim().slice(0, 200);
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}
