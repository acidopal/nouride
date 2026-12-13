/**
 * A running call's last line of output, as whoever watches its turn sees it under the step that runs long: one line,
 * cut, said at most once in a few seconds, the latest kept. A command prints thousands of lines a second; the step
 * needs the one it is at. Fed by `exec` as its output arrives and by a coding CLI's reports of a running command.
 *
 * Cut into lines only once masked as a stream: masked a line at a time against whole values, a value the pipe split
 * between two reads showed its first half, and a key over several lines showed each of them.
 */

import { clip, contained, createLogger } from "@nouride/shared";

const log = createLogger("output-line");

/** The most characters of the line said: a line under a step, not the output. */
export const OUTPUT_LINE_CHARS = 200;
/** Said at most once in this: often enough to see it move, rarely enough that a busy command costs nothing. */
export const OUTPUT_LINE_MS = 3_000;

/** Kept of a line not ended yet, since the next piece may end it. */
const PARTIAL_CHARS = 4 * OUTPUT_LINE_CHARS;

/**
 * The lines of a stream, pieces in: the last line with anything in it, a line not ended yet counted (a progress
 * line rewritten with `\r` never ends). Null where the pieces so far hold none.
 */
export class LastLine {
  private partial = "";

  push(text: string): string | null {
    const pieces = (this.partial + text).split(/\r\n|\r|\n/);
    this.partial = (pieces.at(-1) ?? "").slice(-PARTIAL_CHARS);
    const line = pieces.findLast((piece) => piece.trim() !== "");
    return line === undefined ? null : line.trim();
  }
}

/** One call's lines, said through `say` at most once in `everyMs`, the latest when the wait ends. */
export class OutputLine {
  private lastAt = Number.NEGATIVE_INFINITY;
  private pending: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    private readonly say: (line: string) => void,
    private readonly everyMs = OUTPUT_LINE_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** A line the call is at now. */
  line(text: string): void {
    const line = clip(text.trim(), OUTPUT_LINE_CHARS);
    if (this.stopped || line === "") return;
    const wait = this.lastAt + this.everyMs - this.now();
    if (wait <= 0) {
      this.cancel();
      return this.out(line);
    }
    this.pending = line;
    this.timer ??= setTimeout(
      contained(log, "a running call's line not said", () => {
        this.timer = null;
        const next = this.pending;
        this.pending = null;
        if (next !== null && !this.stopped) this.out(next);
      }),
      wait,
    );
  }

  /** The call ended: nothing more is said of it, a line waiting included. */
  stop(): void {
    this.stopped = true;
    this.cancel();
  }

  /** A line waiting is said no more: the call ended, or a newer one is said now. */
  private cancel(): void {
    this.pending = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private out(line: string): void {
    this.lastAt = this.now();
    this.say(line);
  }
}

/** Pieces of what a call prints, already masked as a stream, cut into the line it is at and said through `said`. */
export class PrintedLines {
  /** A last line for each stream: stderr's output between two pieces of a stdout line is not that line's. */
  private readonly lasts = new Map<string, LastLine>();

  constructor(private readonly said: OutputLine) {}

  readonly piece = (piece: string, stream = "stdout"): void => {
    let last = this.lasts.get(stream);
    if (!last) this.lasts.set(stream, (last = new LastLine()));
    const line = last.push(piece);
    if (line !== null) this.said.line(line);
  };

  stop(): void {
    this.said.stop();
  }
}

/**
 * The values to mask a stream of output against: each whole, and each line of one that holds several (a key file's,
 * eight characters at least), since output can show a key's lines without the whole of it.
 */
export function valuesByLine(values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...values };
  for (const [name, value] of Object.entries(values)) {
    if (!value.includes("\n")) continue;
    for (const [index, line] of value.split(/\r?\n/).entries()) if (line.trim().length >= 8) out[`${name}#${index + 1}`] = line.trim();
  }
  return out;
}
