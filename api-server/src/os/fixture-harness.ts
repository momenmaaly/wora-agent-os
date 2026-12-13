/**
 * The five fixture defects, checked as a harness rather than spent as a workload.
 *
 * A fixture mission costs a planner call and a repair, so once all five have passed
 * the loop has nothing left to run and a block with nothing to do does nothing at
 * all. But the fixtures are also the only thing that would notice if one of them
 * broke again: a test that no longer fails on the buggy source, a fixed source that
 * no longer passes, a marker that stopped printing. That check costs a few hundred
 * milliseconds and needs no model, so it runs on every block whether or not there is
 * any work.
 */
import type { Defect } from './fixture-defects.js';

export interface FixtureRun { code: number; output: string }
export type FixtureRunner = (which: 'buggy' | 'fixed') => FixtureRun;

export interface FixtureCheck {
  id: string;
  ok: boolean;
  /** What the buggy source did: the test must fail and print the marker. */
  buggy: 'fails' | 'passes' | 'no-marker';
  /** What the fixed source did: the test must pass. */
  fixed: 'passes' | 'fails';
}

export function checkFixture(defect: Defect, run: FixtureRunner): FixtureCheck {
  const buggy = run('buggy');
  const fixed = run('fixed');
  const buggyState: FixtureCheck['buggy'] = buggy.code === 0
    ? 'passes'
    : buggy.output.includes(defect.marker) ? 'fails' : 'no-marker';
  const fixedState: FixtureCheck['fixed'] = fixed.code === 0 ? 'passes' : 'fails';
  return { id: defect.id, ok: buggyState === 'fails' && fixedState === 'passes', buggy: buggyState, fixed: fixedState };
}

export function checkFixtures(defects: readonly Defect[], run: FixtureRunner): FixtureCheck[] {
  return defects.map((defect) => checkFixture(defect, run));
}

/** One line per defect, and the count, so a broken fixture is not a silent zero. */
export function harnessLines(checks: readonly FixtureCheck[]): string[] {
  const broken = checks.filter((check) => !check.ok);
  return [
    ...checks.map((check) => `FIXTURE_HARNESS ${JSON.stringify(check)}`),
    `FIXTURE_HARNESS_SUMMARY ${JSON.stringify({ checked: checks.length, ok: checks.length - broken.length, broken: broken.map((check) => check.id) })}`,
  ];
}
