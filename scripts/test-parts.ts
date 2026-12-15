#!/usr/bin/env bun
/**
 * The whole suite as several ordinary runs side by side on one machine, each on its share of the files:
 *
 *   bun run test:parts <parts>        # bun run test:parts 2
 *
 * For where there is one machine: a laptop, a build machine of one's own. On GitHub's runners each part of the suite
 * has a machine of its own (pr.yml, ci.yml, and the Pro checks' workflow). Each part is
 * `bun run test --shard=<i>/<parts>`: the suite as it always ran, one file after another, on its share of the files.
 * Nothing here is a new way to run a test. `bun test --parallel` was tried first and is not used: on a hosted runner
 * one of its workers never answered after a test's stream failed, and the run waited on it until the job's limit.
 *
 * Fewer parts than the machine has cores: a test that measures time is measured against a machine with room, and
 * with every core taken a drawing test took five seconds and a half-second bound was missed.
 *
 * Each part's output is kept apart and printed whole as the part ends, so two parts' lines are never mixed. A test
 * that fails is named the moment it does, with its file (scripts/test-failures.ts), and every one that counts again
 * at the end with the error bun gave: a run cut off before a part printed has said what failed, and a red run says
 * where without its log being read. A part is a run of `scripts/test-run.ts`, so its own output ends with its failed
 * tests, and one listed in `scripts/test-quarantine.ts` does not fail it. The exit is 1 where any part failed, 2 for
 * a number that is not one.
 */

import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Failure, FailureReader } from "./test-failures.ts";
import { QUARANTINE, quarantineOf } from "./test-quarantine.ts";

interface Ended {
  part: number;
  code: number;
  seconds: number;
  log: string;
  failures: Failure[];
  /** The last lines of a part that failed with no test named: what it said as it stopped. */
  tail: string[];
}

const parts = Number(process.argv[2]);
if (!Number.isInteger(parts) || parts < 2 || parts > 16) {
  console.error("usage: bun run test:parts <parts>   (2 to 16: how many runs side by side, each on its share of the files)");
  process.exit(2);
}

const folder = mkdtempSync(join(tmpdir(), "nr-test-parts-"));
const today = new Date().toISOString().slice(0, 10);
const counts = (failure: Failure) => quarantineOf(QUARANTINE, failure, today) === null;
const where = (failure: Failure) => `${failure.file ?? "(file not named)"} > ${failure.name}`;

/** Each line of a stream to `each`, a last line without its newline included when the stream ends. */
function lines(stream: NodeJS.ReadableStream, each: (line: string) => void): void {
  let rest = "";
  stream.on("data", (chunk: Buffer) => {
    const parts = (rest + chunk.toString("utf8")).split("\n");
    rest = parts.pop() ?? "";
    for (const line of parts) each(line.replace(/\r$/, ""));
  });
  stream.on("end", () => rest && each(rest));
}

/** Named at once, apart from the part's own output, which waits for the part to end and holds its annotation. */
function told(part: number, failure: Failure): void {
  process.stdout.write(`── part ${part} of ${parts}: ${counts(failure) ? "FAILED" : "failed in quarantine"} ${where(failure)}\n`);
}

function run(part: number): Promise<Ended> {
  return new Promise((resolve) => {
    const log = join(folder, `part-${part}.log`);
    const out = createWriteStream(log);
    const started = Date.now();
    const failures: Failure[] = [];
    const ended = (code: number) =>
      out.end(() => {
        const tail = code !== 0 && failures.length === 0 ? readFileSync(log, "utf8").trimEnd().split("\n").slice(-20) : [];
        resolve({ part, code, seconds: Math.round((Date.now() - started) / 1000), log, failures, tail });
      });
    const child = spawn(process.execPath, ["run", "test", `--shard=${part}/${parts}`], { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    // One reader for both streams: bun writes a test's results to stderr, and its file's name with them.
    const reader = new FailureReader();
    const read = (line: string) => {
      const failure = reader.line(line);
      if (!failure) return;
      failures.push(failure);
      told(part, failure);
    };
    lines(child.stdout, read);
    lines(child.stderr, read);
    // A part that could not be started is a part that failed, said in its own output.
    child.on("error", (err) => {
      out.write(`could not start part ${part}: ${String(err)}\n`);
      ended(1);
    });
    child.on("close", (code) => ended(code ?? 1));
  });
}

/** A part's output, whole, under a line that says which part it is and how it ended. One at a time. */
let printing: Promise<void> = Promise.resolve();
function print(ended: Ended): Promise<void> {
  printing = printing.then(
    () =>
      new Promise<void>((resolve) => {
        process.stdout.write(`\n── part ${ended.part} of ${parts}: ${ended.code === 0 ? "passed" : "FAILED"} in ${ended.seconds} s ──\n`);
        const text = createReadStream(ended.log);
        text.on("error", () => resolve());
        text.on("end", () => resolve());
        text.pipe(process.stdout, { end: false });
      }),
  );
  return printing;
}

const all = await Promise.all(
  Array.from({ length: parts }, (_, i) => i + 1).map(async (part) => {
    const ended = await run(part);
    await print(ended);
    return ended;
  }),
);
rmSync(folder, { recursive: true, force: true });

const failed = all.filter((ended) => ended.code !== 0);
process.stdout.write(`\n${all.map((ended) => `part ${ended.part} of ${parts}: ${ended.code === 0 ? "passed" : "FAILED"} in ${ended.seconds} s`).join("\n")}\n`);
for (const ended of failed) {
  process.stdout.write(`\n── part ${ended.part} of ${parts} FAILED ──\n`);
  for (const failure of ended.failures.filter(counts)) process.stdout.write(`\n✗ ${where(failure)}\n${failure.detail.map((line) => `    ${line}`).join("\n")}\n`);
  if (ended.failures.filter(counts).length === 0) {
    process.stdout.write(`no test failed in its output: it ended with code ${ended.code}. Its last lines:\n${ended.tail.map((line) => `    ${line}`).join("\n")}\n`);
  }
}
process.stdout.write(failed.length === 0 ? `the suite: every part passed\n` : `\nthe suite: ${failed.length} of ${parts} parts FAILED (part ${failed.map((ended) => ended.part).join(", ")})\n`);
// Set, not called: what is written above is flushed before the process ends.
process.exitCode = failed.length === 0 ? 0 : 1;
