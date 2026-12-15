/**
 * The tests in quarantine: known to fail now and then for a reason that is not the code under test, and written down
 * here so they stop holding a release while that reason is found.
 *
 * A test listed here still runs, everywhere the suite does. When it fails, `scripts/test-run.ts` names it as it names
 * any failed test, marks it as quarantined (a warning on a GitHub run, not an error), and does not count it against
 * the run: a run whose only failed tests are listed here passes. A test that is not listed fails the run as it always
 * did, and so does anything bun could not attribute to a test.
 *
 * This is a place a test passes through, not one it stays in:
 *
 * - An entry says `why`: what was seen (the error, how often, on which machine) and where it is followed, an issue's
 *   link or a line of the backlog. A test nobody is looking at is not quarantined, it is abandoned.
 * - An entry holds for `QUARANTINE_DAYS` from `since`. After that the test counts again, as if it were not listed:
 *   keeping it here longer means a commit that moves the date, and a reviewer who reads why it is still not fixed.
 * - The fix removes the entry in the same commit.
 *
 * An entry that names no test, says nothing of why or is dated wrongly stops every run before it starts
 * (`listProblems`): a list nobody can check is a list of tests that silently stopped counting.
 *
 * Empty is the state it is meant to be in.
 */

import type { Counted, Failure } from "./test-failures.ts";

export interface Quarantined {
  /** The test's file, from the repository's root, as bun names it above the file's results. */
  file: string;
  /** The test's whole name, its describe blocks first, joined as bun joins them: `the block > the test`. */
  name: string;
  /** What was seen, and where it is followed: an issue's link or a backlog line. */
  why: string;
  /** The day it was listed or last reviewed, `YYYY-MM-DD`. */
  since: string;
}

/** How long an entry holds from its `since`. */
export const QUARANTINE_DAYS = 30;

export const QUARANTINE: readonly Quarantined[] = [];

/** The entry that holds a failed test on `today` (`YYYY-MM-DD`), or null: not listed, or listed too long ago. */
export function quarantineOf(list: readonly Quarantined[], failed: { file: string | null; name: string }, today: string): Quarantined | null {
  const entry = list.find((listed) => listed.file === failed.file && listed.name === failed.name);
  return entry && !lapsed(entry, today) ? entry : null;
}

/** Whether an entry's days are over on `today`: a date that cannot be read is one that is over. */
export function lapsed(entry: Quarantined, today: string): boolean {
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${entry.since}T00:00:00Z`)) / 86_400_000;
  return !(days >= 0 && days <= QUARANTINE_DAYS);
}

/** The shortest `why` that can say what was seen and where it is followed. */
const WHY_AT_LEAST = 40;

/**
 * What is wrong with the list, one line each, none when it can be held to: `source` is a file's text, or null for a
 * file that is not there. A test is found by its own name, the words after its last describe block, as its file
 * writes them: one whose name is put together as it runs cannot be listed, and is fixed instead.
 */
export function listProblems(list: readonly Quarantined[], today: string, source: (file: string) => string | null): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const which = `${entry.file} > ${entry.name}`;
    if (seen.has(which)) problems.push(`${which}: listed twice`);
    seen.add(which);
    const text = source(entry.file);
    const own = entry.name.split(" > ").at(-1) ?? "";
    if (text === null) problems.push(`${which}: there is no such file`);
    else if (own === "" || !text.includes(own)) problems.push(`${which}: the file holds no test of that name`);
    if (entry.why.trim().length < WHY_AT_LEAST) problems.push(`${which}: its why says too little (what was seen, and the issue or backlog line that follows it)`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.since) || Number.isNaN(Date.parse(`${entry.since}T00:00:00Z`))) problems.push(`${which}: its since is not a day (YYYY-MM-DD)`);
    else if (entry.since > today) problems.push(`${which}: its since is a day that has not come`);
  }
  return problems;
}

export interface Verdict {
  passed: boolean;
  /** The failed tests that count: not listed, or listed too long ago. */
  blocking: Failure[];
  /** The failed tests an entry holds. */
  quarantined: { failure: Failure; entry: Quarantined }[];
  /** Why a run with no failed test that counts fails all the same; null where it does not, or the tests are why. */
  unexplained: string | null;
}

/**
 * Whether a run passed: its own exit decides, but for a run that failed with every failed test in quarantine. That
 * one passes only where the failed tests read from its output are everything bun failed on: it reached its end, it
 * counted as many failed tests as were read, and nothing was thrown outside a test. A run cut off, a file that could
 * not be loaded or a failure this did not read is not something a list of tests can excuse.
 */
export function verdict(code: number, failures: readonly Failure[], counted: Counted | null, list: readonly Quarantined[], today: string): Verdict {
  const blocking: Failure[] = [];
  const quarantined: Verdict["quarantined"] = [];
  for (const failure of failures) {
    const entry = quarantineOf(list, failure, today);
    if (entry) quarantined.push({ failure, entry });
    else blocking.push(failure);
  }
  if (code === 0) return { passed: true, blocking, quarantined, unexplained: null };
  if (blocking.length > 0 || quarantined.length === 0) return { passed: false, blocking, quarantined, unexplained: null };
  let unexplained: string | null = null;
  if (counted === null) unexplained = "the run ended before bun counted its tests";
  else if (counted.errors > 0) unexplained = `bun counted ${counted.errors} thrown outside any test`;
  else if (counted.failed !== failures.length) unexplained = `bun counted ${counted.failed} failed and ${failures.length} were read from its output`;
  return { passed: unexplained === null, blocking, quarantined, unexplained };
}
