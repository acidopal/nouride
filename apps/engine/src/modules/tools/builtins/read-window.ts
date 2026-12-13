/**
 * A window of a file's lines, read through what `read` opened, a piece at a time: never the whole file in memory. A
 * windowed read is allowed at any size (the cap is on what it returns), and it read the whole file to cut its window:
 * an agent's file with a short text head and a sparse tail of twenty gigabytes cost nothing on disk and had the daemon
 * allocate and read all of it, until the kernel ended the daemon.
 *
 * Lines are what splitting the file's text at every newline gives, as before: a file ending in a newline has an empty
 * last line.
 */

import { readBeneathLater, type Beneath } from "@nouride/runtime";

/** Read at once: enough for a page of lines, small enough that the daemon holds little. */
const PIECE_BYTES = 64 * 1024;
/** A credential file is masked whole before a window is cut from it: such a file is small, and one bigger is not read. */
export const CREDENTIAL_FILE_BYTES = 8 * 1024 * 1024;
/** Past the window, the rest of a file this small is counted for its line total; a bigger one is not read on. */
const COUNTED_BYTES = 8 * 1024 * 1024;
/**
 * Read before the window, at most: a file whose head has few newlines and whose tail is a sparse terabyte with none was
 * read and decoded to its end looking for a line it never reached, minutes of the daemon's time a call. A choice.
 */
export const BEFORE_WINDOW_BYTES = 64 * 1024 * 1024;

export interface Window {
  /** The lines from `offset`, joined, at most `maxChars` of them. */
  text: string;
  /** How many lines `text` holds. */
  lines: number;
  /** Cut at `maxChars`: more of the window was left. */
  cut: boolean;
  /** The file's lines in all, where they were counted to its end; null where the read stopped before. */
  total: number | null;
  /** The window was not reached within `BEFORE_WINDOW_BYTES`: nothing of it is there to return. */
  unreached?: true;
}

/** Lines `offset` (1 first) to `offset + limit - 1` (to the end with no limit), cut at `maxChars`. `read` reads a piece. */
export async function readWindow(
  opened: Beneath,
  offset: number,
  limit: number | undefined,
  maxChars: number,
  read: (opened: Beneath, start: number, length: number) => Promise<Uint8Array> = readBeneathLater,
): Promise<Window> {
  const last = limit === undefined ? Number.POSITIVE_INFINITY : offset + limit - 1;
  const decoder = new TextDecoder();
  let joined = "";
  let kept = 0;
  let line = 1;
  let partial = "";
  let at = 0;
  for (;;) {
    const piece = at < opened.size ? await read(opened, at, Math.min(PIECE_BYTES, opened.size - at)) : new Uint8Array();
    at += piece.length;
    const ended = piece.length === 0;
    const parts = (partial + decoder.decode(piece, { stream: !ended })).split("\n");
    // Ended, the last part is the file's last line, an empty one after a final newline; else it is not ended yet.
    partial = ended ? "" : parts.pop()!;
    for (const part of parts) {
      if (line >= offset && line <= last) {
        joined += (kept > 0 ? "\n" : "") + part;
        kept += 1;
        if (joined.length > maxChars) return cutAt(joined, maxChars);
      }
      line += 1;
    }
    if (ended) return { text: joined, lines: kept, cut: false, total: line - 1 };
    if (line > last && opened.size > COUNTED_BYTES) return { text: joined, lines: kept, cut: false, total: null };
    if (line < offset && at >= BEFORE_WINDOW_BYTES) return { text: "", lines: 0, cut: false, total: null, unreached: true };
    const open = line >= offset && line <= last;
    // A line not ended yet: one in the window is held only up to what the window may return; one outside it is only
    // counted, so nothing of it is held.
    if (open && joined.length + partial.length + (kept > 0 ? 1 : 0) > maxChars) return cutAt(joined + (kept > 0 ? "\n" : "") + partial, maxChars);
    if (!open) partial = partial.slice(partial.length);
  }
}

function cutAt(text: string, maxChars: number): Window {
  const kept = text.slice(0, maxChars);
  return { text: kept, lines: kept.split("\n").length, cut: true, total: null };
}

/** The same window cut from a text already in hand: a credential file, masked whole before it is cut. */
export function windowOfText(text: string, offset: number, limit: number | undefined, maxChars: number): Window {
  const lines = text.split("\n");
  const slice = lines.slice(offset - 1, limit === undefined ? undefined : offset - 1 + limit);
  const joined = slice.join("\n");
  return joined.length > maxChars ? { ...cutAt(joined, maxChars), total: lines.length } : { text: joined, lines: slice.length, cut: false, total: lines.length };
}
