/**
 * Which tests failed, read from bun's own output (scripts/test-failures.ts): what a run of the suite names at its end
 * and annotates on a GitHub run (scripts/test-run.ts), so a red run says which file and test without its log being read.
 */

import { expect, test } from "bun:test";
import { FailureReader, countedIn, failuresIn, isAnnotation } from "../../../../scripts/test-failures.ts";

// As bun writes on a GitHub runner: each file's results in a log group, the source excerpt above the error, and an
// annotation of its own for the error, which names where it was thrown.
const RUNNER = [
  "::group::packages/runtime/tests/other.test.ts:",
  "(pass) other > fine [1.00ms]",
  "::endgroup::",
  "::group::packages/runtime/tests/tar.test.ts:",
  "(pass) what the reader has to get exactly right > every file it opened is closed [5.57ms]",
  "279 |     expect(readdirSync(\"/dev/fd\").length).toBe(before);",
  "                                                ^",
  "error: expect(received).toBe(expected)",
  "",
  "Expected: 15",
  "Received: 13",
  "",
  "      at <anonymous> (/runner/packages/runtime/tests/tar.test.ts:279:43)",
  "",
  "::error file=packages/runtime/tests/tar.test.ts,line=279,col=43,title=error: expect(received).toBe(expected)::Expected: 15%0AReceived: 13",
  "(fail) what the reader has to get exactly right > unpacked twenty times, nothing more is open than before [35.23ms]",
  "(skip) a Mac's fingerprint > on this Mac, rests on its own serial",
  "::endgroup::",
  "",
  "1 tests failed:",
  "(fail) what the reader has to get exactly right > unpacked twenty times, nothing more is open than before",
  "",
  " 5953 pass",
  " 1 fail",
].join("\n");

test("a failed test is named with its file and the error bun gave, without the source excerpt", () => {
  expect(failuresIn(RUNNER)).toEqual([
    {
      file: "packages/runtime/tests/tar.test.ts",
      name: "what the reader has to get exactly right > unpacked twenty times, nothing more is open than before",
      detail: ["error: expect(received).toBe(expected)", "Expected: 15", "Received: 13", "      at <anonymous> (/runner/packages/runtime/tests/tar.test.ts:279:43)"],
      at: { file: "packages/runtime/tests/tar.test.ts", line: 279 },
    },
  ]);
});

// Found before its first run on a runner: the group's command was read as the start of the path, and every failed
// test there was named `::group::packages/…`, a file no annotation can point at.
test("a file is named without the log group bun opens for it, as bun writes it and as a run's log shows it", () => {
  for (const opened of ["::group::", "##[group]", ""]) {
    expect({ opened, failed: failuresIn([`${opened}apps/a.test.ts:`, "(fail) a"].join("\n")) }).toEqual({ opened, failed: [{ file: "apps/a.test.ts", name: "a", detail: [], at: null }] });
  }
});

test("bun's own annotation is no part of the error's text, and is told from any other line", () => {
  expect(failuresIn(RUNNER)[0]?.detail.some((line) => line.includes("::error"))).toBe(false);
  expect(isAnnotation("\x1b[31m::error file=a.test.ts,line=1::boom")).toBe(true);
  expect(isAnnotation("error: boom")).toBe(false);
  expect(isAnnotation("  ::error is a word in a test's own output")).toBe(false);
});

test("a test that timed out says so: under its line on a machine of one's own, in bun's annotation on a runner", () => {
  const local = ["x.test.ts:", "(fail) slow [50.07ms]", "  ^ this test timed out after 50ms.", "(pass) next"].join("\n");
  expect(failuresIn(local)).toEqual([{ file: "x.test.ts", name: "slow", detail: ["this test timed out after 50ms."], at: null }]);
  const runner = ["::group::x.test.ts:", '::error title=error: Test "slow" timed out after 50ms::', "(fail) slow [50.07ms]", "  ^ this test timed out after 50ms.", "::endgroup::"].join("\n");
  expect(failuresIn(runner)).toEqual([{ file: "x.test.ts", name: "slow", detail: ['Test "slow" timed out after 50ms'], at: null }]);
});

test("what bun counted at its end is read, and a run cut off before it has no count", () => {
  expect(countedIn(RUNNER.split("\n"))).toBeNull();
  expect(countedIn([...RUNNER.split("\n"), " 20012 expect() calls", "Ran 5954 tests across 400 files. [301.00s]"])).toEqual({ failed: 1, errors: 0 });
  expect(countedIn([" 3 pass", " 2 fail", "\x1b[31m 1 error\x1b[0m", "Ran 5 tests across 2 files. [1.00s]"])).toEqual({ failed: 2, errors: 1 });
  expect(countedIn([" 3 pass", " 0 fail", "Ran 3 tests across 1 file. [1.00s]"])).toEqual({ failed: 0, errors: 0 });
});

test("bun's list at the end repeats a name without its file: it is not read as a second failure", () => {
  expect(failuresIn(RUNNER)).toHaveLength(1);
});

test("on a machine of one's own the file is a plain line, and lines may end in a carriage return", () => {
  const local = ["apps/engine/tests/a.test.ts:\r", "error: boom\r", "(fail) a > b [2.00ms]\r", "apps/engine/tests/c.test.tsx:", "(fail) c"].join("\n");
  expect(failuresIn(local)).toEqual([
    { file: "apps/engine/tests/a.test.ts", name: "a > b", detail: ["error: boom"], at: null },
    { file: "apps/engine/tests/c.test.tsx", name: "c", detail: [], at: null },
  ]);
});

test("coloured, as bun writes on GitHub's runners, it is read the same", () => {
  const coloured = ["\x1b[1mx.test.ts:\x1b[0m", "\x1b[31merror\x1b[0m: \x1b[2mboom\x1b[0m", "\x1b[31m(fail)\x1b[0m a > b \x1b[2m[1.00ms]\x1b[0m"].join("\n");
  expect(failuresIn(coloured)).toEqual([{ file: "x.test.ts", name: "a > b", detail: ["error: boom"], at: null }]);
});

test("an error with no `error:` line keeps its last lines, and a long one is cut", () => {
  const thrown = ["x.test.ts:", ...Array.from({ length: 30 }, (_, i) => `line ${i}`), "(fail) thrown"].join("\n");
  expect(failuresIn(thrown)[0]?.detail).toEqual(Array.from({ length: 12 }, (_, i) => `line ${i + 18}`));
  const long = ["x.test.ts:", "error: long", ...Array.from({ length: 30 }, (_, i) => `at ${i}`), "(fail) long"].join("\n");
  expect(failuresIn(long)[0]?.detail).toHaveLength(12);
});

test("read line by line, a failure comes back on its own `(fail)` line, as the part runs", () => {
  const reader = new FailureReader();
  expect(reader.line("x.test.ts:")).toBeNull();
  expect(reader.line("error: now")).toBeNull();
  expect(reader.line("(fail) now [1.00ms]")).toEqual({ file: "x.test.ts", name: "now", detail: ["error: now"], at: null });
});

// `bun test --only-failures` leaves out every passing test and every file with none, so a failed test's file is the
// only header left, and a run's count is all that says how many passed.
test("with only failures shown, a failed test still has its file and error, and the count is read", () => {
  const shown = ["bun test v1.4.4", "", "b.test.ts:", "error: expect(received).toBe(expected)", "", "Expected: 2", "Received: 1", "", "(fail) breaks [0.09ms]", "", " 3 pass", " 1 skip", " 1 fail", "Ran 5 tests across 2 files. [4.00ms]"];
  expect(failuresIn(shown.join("\n"))).toEqual([{ file: "b.test.ts", name: "breaks", detail: ["error: expect(received).toBe(expected)", "Expected: 2", "Received: 1"], at: null }]);
  expect(countedIn(shown)).toEqual({ failed: 1, errors: 0 });
});
