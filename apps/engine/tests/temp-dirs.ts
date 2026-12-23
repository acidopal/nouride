/**
 * A folder of its own for everything a test file makes under the temp folder, removed when the file ends.
 *
 * Each folder a test made was once left behind: the missions harness alone left two per call, 146 calls a run, and CI
 * runs the suite twice a push — 13 GB in the CI runner's `/tmp` by 2026-10-29, a disk full enough to fail CI, and a
 * 512 MB `/tmp` on the box filled within one run. Removing what `tempDir` below had made held for the tests that made
 * theirs with it. One full run still left 148 folders: of the tests that make one themselves and never remove it, and
 * of the commands a test starts that make one of their own.
 *
 * So the temp folder itself is the file's own. `bunfig.toml` preloads this before a test file reads where the temp
 * folder is, and the `afterAll` below runs after the file's own: under `--isolate`, as the suite runs, once for each
 * file, and for a run without it once, at its end. Node's exit events do not fire under `bun test`. A command a test
 * starts inherits the folder with the environment, but for one Bun starts without being handed an environment, which
 * gets the one the run began with: the whole run's own folder is what holds that (`scripts/test-run.ts`).
 */

import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Short, since a socket's path has a length it may not pass and some tests put theirs under the temp folder. */
const own = mkdtempSync(join(tmpdir(), "nrt-"));
process.env.TMPDIR = own;

/** A folder for a test, under the file's own. */
export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `nouride-${prefix}-`));
}

afterAll(() => rmSync(own, { recursive: true, force: true }));
