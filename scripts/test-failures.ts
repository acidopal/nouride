/**
 * Which tests failed in `bun test`'s output, with the file each is in and the lines that say why: what
 * scripts/test-parts.ts names the moment a test fails and again at the end, so a red run says where without anyone
 * reading tens of thousands of lines of log, and a run cut off by its job's limit has named what failed before it.
 */

export interface Failure {
  /** The test file, as bun named it above the file's results; null where none was named before it. */
  file: string | null;
  /** The test's name with its describe blocks, as bun's `(fail)` line gives it, without its time. */
  name: string;
  /** The error bun printed for it: from its `error:` line on, without the source excerpt above it. */
  detail: string[];
}

/** A file's results start under its path, on a line of its own; on GitHub's runners inside a log group. */
const FILE = /^(?:##\[group\])?(\S+\.test\.[cm]?[jt]sx?):$/;
const RESULT = /^\((pass|fail|skip|todo)\) (.*?)(?: \[[\d.]+m?s\])?$/;
/** bun's lists at the end of a run repeat names already read, without their files. */
const RECAP = /^\d+ tests? (failed|skipped|todo):$/;
const DETAIL_LINES = 12;
/** bun colours its output on GitHub's runners: a `(fail)` line there starts with an escape sequence. */
const COLOUR = /\x1b\[[0-9;]*m/g;

function detailOf(lines: string[]): string[] {
  const start = lines.findIndex((line) => line.startsWith("error:"));
  const kept = (start === -1 ? lines : lines.slice(start)).filter((line) => line.trim() !== "" && !line.startsWith("##["));
  return start === -1 ? kept.slice(-DETAIL_LINES) : kept.slice(0, DETAIL_LINES);
}

/** Read line by line, as the output comes: each `(fail)` line gives its failure at once. */
export class FailureReader {
  private file: string | null = null;
  private since: string[] = [];
  private ended = false;

  line(raw: string): Failure | null {
    if (this.ended) return null;
    const text = raw.replace(COLOUR, "");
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
    return result[1] === "fail" ? { file: this.file, name: result[2] ?? "", detail: detailOf(lines) } : null;
  }
}

export function failuresIn(output: string): Failure[] {
  const reader = new FailureReader();
  return output.split("\n").flatMap((line) => reader.line(line.replace(/\r$/, "")) ?? []);
}
