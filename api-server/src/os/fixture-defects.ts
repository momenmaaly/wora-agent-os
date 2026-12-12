/**
 * The built-in fixture defects, in one place.
 *
 * The block runner creates these fixtures and asks this list which defects exist
 * rather than keeping its own copy, because a copy drifts. It lives under os/ so
 * the diagnosis code can use the same list: the block's failed-missions line prints
 * a task's issue text for these missions and for nothing else, since the fixtures
 * are ours and their issues are technical, while a mission from a request he wrote
 * carries his words.
 */
export interface Defect {
  id: string;
  module: string;
  buggy: string;
  fixed: string;
  testName: string;
  testBody: string;
  /**
   * The name the buggy and the fixed source export and the test imports. Defaults to
   * the module name, which is right whenever the function is named after its file.
   * It differs for a defect like parse, whose file is parse.mjs and whose function
   * is parseCount. The source is the fact; this adapts the test to it.
   */
  exportName?: string;
  /** Printed by the fixture's own test, so the reproduce step can assert on it. */
  marker: string;
  objective: string;
  defect: string;
}

export const DEFECTS: Defect[] = [
  {
    id: 'add', module: 'add', marker: 'WINDOW-DEFECT-add',
    buggy: 'export function add(a, b) {\n  return a - b;\n}\n',
    fixed: 'export function add(a, b) {\n  return a + b;\n}\n',
    testName: 'adds two numbers',
    testBody: 'assert.equal(add(2, 3), 5);',
    objective: 'Repair the defect in fixture/src/add.mjs: add(2, 3) returns -1 because the function subtracts instead of adding. The failing test is test/add.test.mjs.',
    defect: 'add() subtracts instead of adding',
  },
  {
    id: 'clamp', module: 'clamp', marker: 'WINDOW-DEFECT-clamp',
    buggy: 'export function clamp(value, low, high) {\n  return Math.min(value, high);\n}\n',
    fixed: 'export function clamp(value, low, high) {\n  return Math.min(Math.max(value, low), high);\n}\n',
    testName: 'clamps below the low bound',
    testBody: 'assert.equal(clamp(-5, 0, 10), 0);',
    objective: 'Repair the defect in fixture/src/clamp.mjs: clamp(-5, 0, 10) returns -5 instead of 0 because the lower bound is never applied. The failing test is test/clamp.test.mjs.',
    defect: 'clamp() never applies the lower bound',
  },
  {
    id: 'slug', module: 'slug', marker: 'WINDOW-DEFECT-slug',
    buggy: "export function slug(text) {\n  return text.toLowerCase().replace(/ /g, '-');\n}\n",
    fixed: "export function slug(text) {\n  return text.toLowerCase().trim().replace(/\\s+/g, '-');\n}\n",
    testName: 'collapses repeated whitespace',
    testBody: "assert.equal(slug('Hello   World'), 'hello-world');",
    objective: 'Repair the defect in fixture/src/slug.mjs: slug("Hello   World") returns "hello---world" because each space becomes a dash. The failing test is test/slug.test.mjs.',
    defect: 'slug() turns every space into a dash instead of collapsing runs',
  },
  {
    id: 'unique', module: 'unique', marker: 'WINDOW-DEFECT-unique',
    buggy: 'export function unique(values) {\n  return values;\n}\n',
    fixed: 'export function unique(values) {\n  return [...new Set(values)];\n}\n',
    testName: 'removes duplicates',
    testBody: 'assert.deepEqual(unique([1, 1, 2]), [1, 2]);',
    objective: 'Repair the defect in fixture/src/unique.mjs: unique([1, 1, 2]) returns [1, 1, 2] because the function returns its input. The failing test is test/unique.test.mjs.',
    defect: 'unique() returns its input unchanged',
  },
  {
    id: 'parse', module: 'parse', exportName: 'parseCount', marker: 'WINDOW-DEFECT-parse',
    buggy: 'export function parseCount(text) {\n  return Number(text);\n}\n',
    fixed: 'export function parseCount(text) {\n  const value = Number.parseInt(String(text).trim(), 10);\n  return Number.isNaN(value) ? 0 : value;\n}\n',
    testName: 'parses a padded integer and defaults garbage to zero',
    testBody: "assert.equal(parseCount(' 42 '), 42);\n  assert.equal(parseCount('abc'), 0);",
    objective: 'Repair the defect in fixture/src/parse.mjs: parseCount(" 42 ") returns NaN because Number() rejects the padding, and parseCount("abc") returns NaN instead of 0. The failing test is test/parse.test.mjs.',
    defect: 'parseCount() returns NaN for padded integers and for garbage',
  },
];

/** The name a defect's source exports and its test imports. */
export function exportNameOf(defect: Defect): string {
  return defect.exportName ?? defect.module;
}

/**
 * The generated test file. The marker line is what the reproduce step's issue check
 * reads and must stay exactly as it is.
 */
export function fixtureTestSource(defect: Defect): string {
  return `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ${exportNameOf(defect)} } from '../src/${defect.module}.mjs';\ntest('${defect.testName}', () => {\n  console.log('${defect.marker}');\n  ${defect.testBody}\n});\n`;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * Why a defect's generated test could not run: the name its test imports must be
 * exported by both the buggy and the fixed source, and the test body must call it.
 * An import the source does not provide is a SyntaxError before the test body runs,
 * so the marker never prints and the defect is unreproducible whatever the planner does.
 */
export function fixtureProblems(defect: Defect): string[] {
  const problems: string[] = [];
  const imported = /import \{ ([A-Za-z0-9_$]+) \} from '\.\.\/src\//u.exec(fixtureTestSource(defect))?.[1] ?? '';
  if (!imported) return [`${defect.id}: the generated test has no named import`];
  const exported = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${escapeRegExp(imported)}\\b`, 'u');
  for (const [label, source] of [['buggy', defect.buggy], ['fixed', defect.fixed]] as const) {
    if (!exported.test(source)) problems.push(`${defect.id}: the test imports "${imported}" but the ${label} source does not export it`);
  }
  if (!defect.testBody.includes(`${imported}(`)) problems.push(`${defect.id}: the test body never calls "${imported}"`);
  return problems;
}
