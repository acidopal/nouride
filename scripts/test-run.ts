#!/usr/bin/env bun
/**
 * One run of the tests, as `bun run test` and `bun run test:contracts` start it:
 *
 *   bun run scripts/test-run.ts bun test --isolate … [what the caller adds: --shard=2/4]
 *
 * The command after this script's name is run as it is written and its output passed on as it comes, so a run reads
 * as bun wrote it. Four things are added, the same on a machine of one's own, in a part of the suite on a GitHub
 * runner and in the Pro checks:
 *
 * - The run has a folder of its own under the temp folder, which the command and everything it starts are given as
 *   theirs, and which is removed when the command ends, however it ended. Each test file removes its own folder as it
 *   ends (`apps/engine/tests/temp-dirs.ts`); this one holds what is made outside those.
 * - Every failed test is named again at the end, with its file and the error bun gave (its `Expected` and `Received`
 *   among it). bun names a failed test once more at its end without its file, and its error is tens of thousands of
 *   lines above.
 * - On a GitHub run each is an annotation with the test's name. bun writes one of its own for every error, titled
 *   with the error and not the test; that one is replaced, so a failure is annotated once.
 * - A failed test listed in `scripts/test-quarantine.ts` is named, marked as quarantined and not counted: the run
 *   passes where every failed test is listed there and bun had no other reason to fail.
 *
 * Its exit is the command's own, but 0 for a run that failed on quarantined tests alone, and 2 for no command or
 * a quarantine list that cannot be held to.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Failure, FailureReader, countedIn, isAnnotation } from "./test-failures.ts";
import { QUARANTINE, type Quarantined, lapsed, listProblems, quarantineOf, verdict } from "./test-quarantine.ts";

const command = process.argv.slice(2);
if (command.length === 0) {
  console.error("usage: bun run scripts/test-run.ts <command…>   (what `bun run test` is: bun test, its flags and folders)");
  process.exit(2);
}

const onGitHub = process.env.GITHUB_ACTIONS === "true";
const today = new Date().toISOString().slice(0, 10);
const problems = listProblems(QUARANTINE, today, (file) => (existsSync(file) ? readFileSync(file, "utf8") : null));
if (problems.length > 0) {
  console.error(`scripts/test-quarantine.ts cannot be held to, so nothing is run:\n${problems.map((line) => `  ${line}`).join("\n")}`);
  process.exit(2);
}
const where = (failure: Failure) => `${failure.file ?? "(file not named)"} > ${failure.name}`;
const say = (text: string) => process.stdout.write(`${text}\n`);

/** A value of a workflow command, as the runner reads it back; a property's may hold neither `:` nor `,`. */
const data = (text: string) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const property = (text: string) => data(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** The annotation of one failed test: an error where it was thrown, or a warning for one in quarantine. */
function annotate(failure: Failure, held: Quarantined | null): void {
  const place = failure.at ?? (failure.file ? { file: failure.file, line: 0 } : null);
  const props = [place && `file=${property(place.file)}`, place?.line ? `line=${place.line}` : "", `title=${property(held ? `quarantined: ${failure.name}` : failure.name)}`].filter(Boolean).join(",");
  const lines = [failure.file ?? "", ...(held ? [`in quarantine since ${held.since}: ${held.why}`] : []), ...(failure.detail.length > 0 ? failure.detail : ["no error was printed"])];
  say(`::${held ? "warning" : "error"} ${props}::${data(lines.filter(Boolean).join("\n"))}`);
}

/**
 * The command with its two streams as one, in the order it wrote them: bun writes a test's results to one and what
 * the test printed to the other, and read apart a result is no longer under the lines that led to it.
 */
const temp = mkdtempSync(join(tmpdir(), "nrt-run-"));
const child = spawn("sh", ["-c", 'exec "$@" 2>&1', "sh", ...command], {
  stdio: ["inherit", "pipe", "inherit"],
  // A pipe is not a terminal: asked for, where this run is on one, so a run by hand keeps bun's colours.
  env: { ...process.env, TMPDIR: temp, ...(process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: "1" } : {}) },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));

const reader = new FailureReader();
const failures: Failure[] = [];
/** The run's last lines, where bun counts what it ran. */
const tail: string[] = [];
/** bun's own annotations since the last result: replaced where a failed test follows, passed on where none does. */
let annotations: string[] = [];

function read(line: string): void {
  if (onGitHub && isAnnotation(line)) {
    annotations.push(line);
    reader.line(line);
    return;
  }
  const failure = reader.line(line);
  // An error outside any test has no result after it: a file's next header, or the run's end, lets it through.
  if (!failure && annotations.length > 0 && !/^\s*$/.test(line)) for (const kept of annotations.splice(0)) say(kept);
  say(line);
  tail.push(line);
  if (tail.length > 60) tail.shift();
  if (!failure) return;
  annotations = [];
  failures.push(failure);
  if (onGitHub) annotate(failure, quarantineOf(QUARANTINE, failure, today));
}

let rest = "";
child.stdout.on("data", (chunk: Buffer) => {
  const lines = (rest + chunk.toString("utf8")).split("\n");
  rest = lines.pop() ?? "";
  for (const line of lines) read(line.replace(/\r$/, ""));
});

function told(failure: Failure, mark: string, held: Quarantined | null): void {
  say(`\n${mark} ${where(failure)}`);
  if (held) say(`    in quarantine since ${held.since}: ${held.why}`);
  for (const line of failure.detail.length > 0 ? failure.detail : ["no error was printed"]) say(`    ${line}`);
}

child.on("error", (err) => {
  console.error(`could not start ${command.join(" ")}: ${String(err)}`);
  rmSync(temp, { recursive: true, force: true });
  process.exitCode = 1;
});
child.on("close", (status) => {
  rmSync(temp, { recursive: true, force: true });
  if (rest) read(rest);
  for (const kept of annotations) say(kept);
  const code = status ?? 1;
  const judged = verdict(code, failures, countedIn(tail), QUARANTINE, today);
  if (failures.length > 0) {
    if (judged.blocking.length > 0) say(`\n── ${judged.blocking.length} failed ──`);
    for (const failure of judged.blocking) told(failure, "✗", null);
    if (judged.quarantined.length > 0) say(`\n── ${judged.quarantined.length} failed in quarantine, not counted (scripts/test-quarantine.ts) ──`);
    for (const { failure, entry } of judged.quarantined) told(failure, "~", entry);
    if (judged.unexplained) say(`\n✗ ${judged.unexplained}: the run fails on that, whatever is in quarantine.`);
    say(judged.passed ? `\nthe run: passed, with ${judged.quarantined.length} in quarantine that failed` : `\nthe run: FAILED`);
  }
  for (const entry of QUARANTINE.filter((listed) => lapsed(listed, today))) {
    say(`${onGitHub ? "::warning title=a quarantine entry is over::" : "! "}${entry.file} > ${entry.name} has been in quarantine since ${entry.since}: it counts again. Fix it, or review the entry (scripts/test-quarantine.ts).`);
  }
  // Set, not called: what is written above is flushed before the process ends.
  process.exitCode = judged.passed ? 0 : code || 1;
});
