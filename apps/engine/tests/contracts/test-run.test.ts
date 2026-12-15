/**
 * `scripts/test-run.ts`, what `bun run test` runs bun's tests through: the output passed on as bun wrote it, every
 * failed test named again at the end with its file and error, one annotation for each on a GitHub run, and a failed
 * test in quarantine (`scripts/test-quarantine.ts`) named and not counted. Run here over a stand-in for bun: a script
 * that prints what the test gives it, on the streams bun uses, and exits as told.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Failure } from "../../../../scripts/test-failures.ts";
import { QUARANTINE, QUARANTINE_DAYS, type Quarantined, lapsed, listProblems, quarantineOf, verdict } from "../../../../scripts/test-quarantine.ts";

const ROOT = join(import.meta.dir, "../../../..");
const SCRIPT = join(ROOT, "scripts/test-run.ts");

/** bun's stand-in: each line of `lines.json` to the stream it names, in order, then the exit in `code`. */
const STAND_IN = `
import { readFileSync, writeSync } from "node:fs";
const here = import.meta.dir;
for (const [stream, line] of JSON.parse(readFileSync(here + "/lines.json", "utf8"))) writeSync(stream === "out" ? 1 : 2, line + "\\n");
process.exit(Number(readFileSync(here + "/code", "utf8")));
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nr-test-run-"));
  writeFileSync(join(dir, "bun-stand-in.ts"), STAND_IN);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(lines: [stream: "out" | "err", line: string][], code: number, env: Record<string, string> = {}): { status: number | null; out: string; err: string } {
  writeFileSync(join(dir, "lines.json"), JSON.stringify(lines));
  writeFileSync(join(dir, "code"), String(code));
  const { GITHUB_ACTIONS: _runner, ...own } = process.env;
  const ran = spawnSync(process.execPath, ["run", SCRIPT, process.execPath, join(dir, "bun-stand-in.ts")], { cwd: ROOT, encoding: "utf8", timeout: 20_000, env: { ...own, ...env } });
  return { status: ran.status, out: ran.stdout, err: ran.stderr };
}

/** One file with a test that passes and one that fails, as bun writes them: results on stderr, a test's own words on stdout. */
const RED: [stream: "out" | "err", line: string][] = [
  ["err", "apps/a.test.ts:"],
  ["out", "what the passing test printed"],
  ["err", "(pass) a > fine [1.00ms]"],
  ["err", '12 |     expect(seen).toBe("three");'],
  ["err", "error: expect(received).toBe(expected)"],
  ["err", ""],
  ["err", 'Expected: "three"'],
  ["err", 'Received: "nine"'],
  ["err", ""],
  ["err", "      at <anonymous> (/work/apps/a.test.ts:12:18)"],
  ["err", "(fail) a > counts, with: a colon [2.00ms]"],
  ["err", ""],
  ["err", "1 tests failed:"],
  ["err", "(fail) a > counts, with: a colon [2.00ms]"],
  ["err", ""],
  ["err", " 1 pass"],
  ["err", " 1 fail"],
  ["err", "Ran 2 tests across 1 file. [3.00ms]"],
];

describe("a run of the tests", () => {
  test("that passes is bun's own output, line for line and in bun's order, and nothing more", () => {
    const lines: [stream: "out" | "err", line: string][] = [["err", "apps/a.test.ts:"], ["out", "printed by the test"], ["err", "(pass) a > fine [1.00ms]"], ["err", " 1 pass"], ["err", " 0 fail"]];
    const ran = run(lines, 0);
    expect(ran.status).toBe(0);
    // Both of bun's streams as one, in the order they were written: a result under the lines that led to it.
    expect(ran.out).toBe(`${lines.map(([, line]) => line).join("\n")}\n`);
    expect(ran.err).toBe("");
  });

  test("that fails keeps bun's exit, and names each failed test again at its end: file, name, Expected and Received", () => {
    const ran = run(RED, 1);
    expect(ran.status).toBe(1);
    expect(ran.out).toStartWith(`${RED.map(([, line]) => line).join("\n")}\n`);
    const end = ran.out.slice(ran.out.indexOf("── 1 failed ──"));
    expect(end).toContain("✗ apps/a.test.ts > a > counts, with: a colon\n    error: expect(received).toBe(expected)\n    Expected: \"three\"\n    Received: \"nine\"\n");
    expect(end).toEndWith("the run: FAILED\n");
    // Not a runner: no command for one.
    expect(ran.out).not.toContain("::error");
  });

  test("a run that fails with no failed test in its output fails as it did: nothing is made up, nothing excused", () => {
    const ran = run([["err", "error: Cannot find module './gone.ts'"], ["err", " 0 pass"], ["err", " 1 error"]], 1);
    expect(ran.status).toBe(1);
    expect(ran.out).not.toContain("── ");
    expect(run([["err", "killed"]], 137).status).toBe(137);
  });

  test("with no command is a misuse", () => {
    const ran = spawnSync(process.execPath, ["run", SCRIPT], { cwd: ROOT, encoding: "utf8", timeout: 20_000 });
    expect(ran.status).toBe(2);
    expect(ran.stderr).toContain("usage: bun run scripts/test-run.ts <command…>");
  });
});

describe("on a GitHub run", () => {
  const annotated = (at: number, line: [stream: "out" | "err", line: string]) => [...RED.slice(0, at), line, ...RED.slice(at)];
  const BUNS: [stream: "out" | "err", line: string] = ["err", "::error file=apps/a.test.ts,line=12,col=18,title=error: expect(received).toBe(expected)::Expected: \"three\"%0AReceived: \"nine\""];

  test("a failed test is annotated once, where it was thrown, under its own name: bun's annotation, titled with the error, is replaced", () => {
    const ran = run(annotated(10, BUNS), 1, { GITHUB_ACTIONS: "true" });
    expect(ran.status).toBe(1);
    const commands = ran.out.split("\n").filter((line) => line.startsWith("::"));
    // A name's colon and comma are written so the runner does not read them as the end of the title.
    expect(commands).toEqual([
      '::error file=apps/a.test.ts,line=12,title=a > counts%2C with%3A a colon::apps/a.test.ts%0Aerror: expect(received).toBe(expected)%0AExpected: "three"%0AReceived: "nine"%0A      at <anonymous> (/work/apps/a.test.ts:12:18)',
    ]);
    // Right under the test's own line.
    expect(ran.out).toContain(`(fail) a > counts, with: a colon [2.00ms]\n${commands[0]}\n`);
  });

  test("an error bun annotated outside any test keeps bun's annotation", () => {
    const loose: [stream: "out" | "err", line: string][] = [["err", "apps/b.test.ts:"], ["err", "error: Cannot find module './gone.ts'"], ["err", "::error file=apps/b.test.ts,line=1,col=1,title=error: Cannot find module::"], ["err", "# Unhandled error between tests"], ["err", " 1 error"]];
    const ran = run(loose, 1, { GITHUB_ACTIONS: "true" });
    expect(ran.status).toBe(1);
    expect(ran.out).toBe(`${loose.map(([, line]) => line).join("\n")}\n`);
  });
});

const FAILED: Failure = { file: "apps/a.test.ts", name: "a > counts", detail: ["error: boom"], at: null };
const LISTED: Quarantined = { file: "apps/a.test.ts", name: "a > counts", why: "Counts nine where three are there, about one run in twenty on a hosted runner: issue 123.", since: "2026-12-01" };
const COUNTED = { failed: 1, errors: 0 };

describe("a failed test in quarantine", () => {
  test("is held by its entry for its days, by file and whole name, and counts again after them", () => {
    expect(quarantineOf([LISTED], FAILED, "2026-12-01")).toBe(LISTED);
    expect(quarantineOf([LISTED], FAILED, "2026-12-31")).toBe(LISTED);
    expect(QUARANTINE_DAYS).toBe(30);
    expect(quarantineOf([LISTED], FAILED, "2027-01-01")).toBeNull();
    expect(lapsed(LISTED, "2027-01-01")).toBe(true);
    // Listed for a day that has not come, or one that cannot be read: not held.
    expect(quarantineOf([LISTED], FAILED, "2026-11-30")).toBeNull();
    expect(quarantineOf([{ ...LISTED, since: "soon" }], FAILED, "2026-12-02")).toBeNull();
    expect(quarantineOf([LISTED], { ...FAILED, name: "a > counts again" }, "2026-12-02")).toBeNull();
    expect(quarantineOf([LISTED], { ...FAILED, file: "apps/b.test.ts" }, "2026-12-02")).toBeNull();
    expect(quarantineOf([LISTED], { ...FAILED, file: null }, "2026-12-02")).toBeNull();
  });

  test("does not fail a run it is the only failure of", () => {
    const judged = verdict(1, [FAILED], COUNTED, [LISTED], "2026-12-02");
    expect(judged).toEqual({ passed: true, blocking: [], quarantined: [{ failure: FAILED, entry: LISTED }], unexplained: null });
  });

  test("excuses nothing else: a test not listed beside it, an entry whose days are over, a run that passed anyway", () => {
    const other: Failure = { ...FAILED, name: "a > other" };
    expect(verdict(1, [FAILED, other], { failed: 2, errors: 0 }, [LISTED], "2026-12-02")).toMatchObject({ passed: false, blocking: [other], unexplained: null });
    expect(verdict(1, [FAILED], COUNTED, [LISTED], "2027-02-01")).toMatchObject({ passed: false, blocking: [FAILED], quarantined: [] });
    expect(verdict(1, [], null, [LISTED], "2026-12-02")).toMatchObject({ passed: false, blocking: [], unexplained: null });
    expect(verdict(0, [], { failed: 0, errors: 0 }, [LISTED], "2026-12-02").passed).toBe(true);
  });

  test("and not what bun failed on besides: a run cut off, an error outside any test, a failure that was not read", () => {
    expect(verdict(137, [FAILED], null, [LISTED], "2026-12-02")).toMatchObject({ passed: false, unexplained: "the run ended before bun counted its tests" });
    expect(verdict(1, [FAILED], { failed: 1, errors: 2 }, [LISTED], "2026-12-02")).toMatchObject({ passed: false, unexplained: "bun counted 2 thrown outside any test" });
    expect(verdict(1, [FAILED], { failed: 3, errors: 0 }, [LISTED], "2026-12-02")).toMatchObject({ passed: false, unexplained: "bun counted 3 failed and 1 were read from its output" });
  });
});

describe("the quarantine list", () => {
  const source = (file: string) => (file === "apps/a.test.ts" ? 'describe("a", () => { test("counts", () => {}); });' : null);

  test("is held to only where each entry names a test that is there, says why, and is dated", () => {
    expect(listProblems([LISTED], "2026-12-02", source)).toEqual([]);
    const problem = (entry: Quarantined) => listProblems([entry], "2026-12-02", source);
    expect(problem({ ...LISTED, file: "apps/gone.test.ts" })).toEqual(["apps/gone.test.ts > a > counts: there is no such file"]);
    expect(problem({ ...LISTED, name: "a > renamed since" })).toEqual(["apps/a.test.ts > a > renamed since: the file holds no test of that name"]);
    expect(problem({ ...LISTED, why: "flaky" })).toEqual(["apps/a.test.ts > a > counts: its why says too little (what was seen, and the issue or backlog line that follows it)"]);
    expect(problem({ ...LISTED, since: "12/01/2026" })).toEqual(["apps/a.test.ts > a > counts: its since is not a day (YYYY-MM-DD)"]);
    expect(problem({ ...LISTED, since: "2026-12-09" })).toEqual(["apps/a.test.ts > a > counts: its since is a day that has not come"]);
    expect(listProblems([LISTED, LISTED], "2026-12-02", source)).toEqual(["apps/a.test.ts > a > counts: listed twice"]);
  });

  test("as it stands can be held to, and every run reads it before it starts", () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(listProblems(QUARANTINE, today, (file) => { try { return readFileSync(join(ROOT, file), "utf8"); } catch { return null; } })).toEqual([]);
    const script = readFileSync(SCRIPT, "utf8");
    expect(script.indexOf("listProblems(QUARANTINE")).toBeGreaterThan(-1);
    expect(script.indexOf("listProblems(QUARANTINE")).toBeLessThan(script.indexOf("spawn("));
  });
});
