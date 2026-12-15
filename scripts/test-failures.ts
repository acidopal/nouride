/**
 * Which tests failed in `bun test`'s output, with the file each is in and the lines that say why: what
 * scripts/test-run.ts names at the end of every run of the suite and writes on a GitHub run as an annotation, so a
 * red run says where without anyone reading tens of thousands of lines of log, and what scripts/test-parts.ts names
 * the moment a test fails in one of its parts.
 */

export interface Failure {
  /** The test file, as bun named it above the file's results; null where none was named before it. */
  file: string | null;
  /** The test's name with its describe blocks, as bun's `(fail)` line gives it, without its time. */
  name: string;
  /** The error bun printed for it: from its `error:` line on, without the source excerpt above it. */
  detail: string[];
  /** Where it was thrown, as bun's own annotation on a GitHub run says; null anywhere else, and for a timeout. */
  at: { file: string; line: number } | null;
}

/**
 * A file's results start under its path, on a line of its own. On GitHub's runners bun opens a log group with it
 * (`::group::`), which the run's log shows as `##[group]`: read without either, or the file is named with the
 * command in front of it.
 */
const FILE = /^(?:::group::|##\[group\])?([^\s:]\S*\.(?:test|spec)\.[cm]?[jt]sx?):$/;
const RESULT = /^\((pass|fail|skip|todo)\) (.*?)(?: \[[\d.]+m?s\])?$/;
/** bun's lists at the end of a run repeat names already read, without their files. */
const RECAP = /^\d+ tests? (failed|skipped|todo):$/;
/** bun's own annotation of an error on a GitHub run: where it was thrown, when it names a place. */
const ANNOTATION = /^::error (?:file=([^,:]+),line=(\d+)[^:]*)?/;
const TITLE = /^::error (?:[^:]*,)?title=(?:error: )?(.+?)::/;
/** Written under a test's `(fail)` line, not above it. */
const TIMED_OUT = /^\s*\^ this test timed out after /;
const DETAIL_LINES = 12;
/** bun colours its output on GitHub's runners: a `(fail)` line there starts with an escape sequence. */
const COLOUR = /\x1b\[[0-9;]*m/g;

/** A line the runner reads as a command, or shows as one: no part of an error's text. */
const command = (line: string) => line.startsWith("::") || line.startsWith("##[");

/** A line of bun's own annotation of an error on a GitHub run, colours and all. */
export function isAnnotation(raw: string): boolean {
  return raw.replace(COLOUR, "").startsWith("::error ");
}

function detailOf(lines: string[]): string[] {
  const text = lines.filter((line) => line.trim() !== "" && !command(line));
  // A test that timed out has no error above its line; on a GitHub run bun's annotation says it, in its title.
  if (text.length === 0) return lines.flatMap((line) => TITLE.exec(line)?.[1] ?? []).slice(0, 1);
  const start = text.findIndex((line) => line.startsWith("error:"));
  return start === -1 ? text.slice(-DETAIL_LINES) : text.slice(start, start + DETAIL_LINES);
}

function placeOf(lines: string[]): Failure["at"] {
  for (const line of lines) {
    const place = ANNOTATION.exec(line);
    if (place?.[1]) return { file: place[1], line: Number(place[2]) };
  }
  return null;
}

/** Read line by line, as the output comes: each `(fail)` line gives its failure at once. */
export class FailureReader {
  private file: string | null = null;
  private since: string[] = [];
  private ended = false;
  private last: Failure | null = null;

  line(raw: string): Failure | null {
    if (this.ended) return null;
    const text = raw.replace(COLOUR, "");
    // A timeout is said under the test's line: added to the failure already given, which is read at the run's end.
    const timedOut = this.last;
    this.last = null;
    if (timedOut && TIMED_OUT.test(text)) {
      if (!timedOut.detail.some((line) => line.includes("timed out"))) timedOut.detail.push(text.trim().replace(/^\^ /, ""));
      return null;
    }
    if (RECAP.test(text)) {
      this.ended = true;
      return null;
    }
    const header = FILE.exec(text);
    if (header) {
      this.file = header[1] ?? null;
      this.since = [];
      return null;
    }
    const result = RESULT.exec(text);
    if (!result) {
      this.since.push(text);
      return null;
    }
    const lines = this.since;
    this.since = [];
    if (result[1] !== "fail") return null;
    this.last = { file: this.file, name: result[2] ?? "", detail: detailOf(lines), at: placeOf(lines) };
    return this.last;
  }
}

export function failuresIn(output: string): Failure[] {
  const reader = new FailureReader();
  return output.split("\n").flatMap((line) => reader.line(line.replace(/\r$/, "")) ?? []);
}

/** What bun counted at the end of a run that reached its end: null for one that was cut off before it. */
export interface Counted {
  failed: number;
  /** Errors thrown outside any test: a file that could not be loaded, a rejection nobody waited for. */
  errors: number;
}

export function countedIn(lines: readonly string[]): Counted | null {
  const text = lines.map((line) => line.replace(COLOUR, ""));
  if (!text.some((line) => /^Ran \d+ tests? across \d+ files?\./.test(line))) return null;
  const count = (word: string) => Number(text.map((line) => new RegExp(`^ *(\\d+) ${word}$`).exec(line)?.[1]).find((n) => n !== undefined) ?? 0);
  return { failed: count("fail"), errors: count("errors?") };
}
