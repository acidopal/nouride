/**
 * Which tests failed, read from bun's own output (scripts/test-failures.ts): what the suite's parts name the moment a
 * test fails and again at the end, so a red run says which file and test without its log being read.
 */

import { expect, test } from "bun:test";
import { FailureReader, failuresIn } from "../../../../scripts/test-failures.ts";

// As a GitHub runner's log has it: each file's results in a log group, the source excerpt above the error.
const RUNNER = [
  "##[group]packages/runtime/tests/other.test.ts:",
  "(pass) other > fine [1.00ms]",
  "##[endgroup]",
  "##[group]packages/runtime/tests/tar.test.ts:",
  "(pass) what the reader has to get exactly right > every file it opened is closed [5.57ms]",
  "279 |     expect(readdirSync(\"/dev/fd\").length).toBe(before);",
  "                                                ^",
  "error: expect(received).toBe(expected)",
  "",
  "Expected: 15",
  "Received: 13",
  "",
  "      at <anonymous> (/runner/packages/runtime/tests/tar.test.ts:279:43)",
  "##[error]Expected: 15",
  "(fail) what the reader has to get exactly right > unpacked twenty times, nothing more is open than before [35.23ms]",
  "(skip) a Mac's fingerprint > on this Mac, rests on its own serial",
  "##[endgroup]",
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
    },
  ]);
});

test("bun's list at the end repeats a name without its file: it is not read as a second failure", () => {
  expect(failuresIn(RUNNER)).toHaveLength(1);
});

test("on a machine of one's own the file is a plain line, and lines may end in a carriage return", () => {
  const local = ["apps/engine/tests/a.test.ts:\r", "error: boom\r", "(fail) a > b [2.00ms]\r", "apps/engine/tests/c.test.tsx:", "(fail) c"].join("\n");
  expect(failuresIn(local)).toEqual([
    { file: "apps/engine/tests/a.test.ts", name: "a > b", detail: ["error: boom"] },
    { file: "apps/engine/tests/c.test.tsx", name: "c", detail: [] },
  ]);
});

test("coloured, as bun writes on GitHub's runners, it is read the same", () => {
  const coloured = ["\x1b[1mx.test.ts:\x1b[0m", "\x1b[31merror\x1b[0m: \x1b[2mboom\x1b[0m", "\x1b[31m(fail)\x1b[0m a > b \x1b[2m[1.00ms]\x1b[0m"].join("\n");
  expect(failuresIn(coloured)).toEqual([{ file: "x.test.ts", name: "a > b", detail: ["error: boom"] }]);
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
  expect(reader.line("(fail) now [1.00ms]")).toEqual({ file: "x.test.ts", name: "now", detail: ["error: now"] });
});
