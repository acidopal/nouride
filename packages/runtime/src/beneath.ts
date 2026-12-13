/**
 * A file the file tools read, opened as it is at that moment and confirmed to be beneath a folder the agent may use,
 * then read through that very descriptor. The tools checked a path (`resolveWithin`, links followed) and then read it
 * by path again: an agent that swapped a link in between, in a folder it writes, had the daemon read through it, as
 * Nouride's own user, wherever the link pointed, another agent's folder or a person's folder given to someone else.
 * Opened without following a last link, what was opened is where the kernel says it is (`/proc/self/fd`, Linux); on a
 * Mac, which has no such file, the path is resolved again and must still be the very file opened (its device and
 * inode). Anything else is refused as moved while it was read.
 */

import { closeSync, constants, fstatSync, openSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import { relative } from "node:path";
import { escapes } from "./path.ts";

/** A file opened beneath a root: its descriptor, and what it was when opened. Closed with `closeBeneath`. */
export interface Beneath {
  fd: number;
  size: number;
  isDirectory: boolean;
  /** Where it is, as the kernel has it. */
  at: string;
}

/** Where the file open on `fd` is now, or null where that cannot be said. `path` is the one it was opened by. */
function openedAt(fd: number, path: string): string | null {
  try {
    if (process.platform === "linux") return readlinkSync(`/proc/self/fd/${fd}`);
    const now = realpathSync.native(path);
    const opened = fstatSync(fd);
    const there = statSync(now);
    return opened.dev === there.dev && opened.ino === there.ino ? now : null;
  } catch {
    return null;
  }
}

function realRoot(root: string): string {
  try {
    return realpathSync.native(root);
  } catch {
    return root;
  }
}

/**
 * `path`, already resolved inside one of `roots`, opened to read and confirmed beneath one of them as it was opened:
 * `missing` where nothing is there, `moved` where a link stands where it was or what was opened is outside them all.
 * Any other failure (no right to read it) is thrown, as a read by path threw it.
 */
export function openBeneath(roots: readonly string[], path: string): Beneath | "missing" | "moved" {
  let fd: number;
  try {
    // Never waiting on a pipe or a device that never answers: nothing there is a file to read.
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ENOENT" || code === "ENOTDIR") return "missing";
    if (code === "ELOOP") return "moved";
    throw err;
  }
  const at = openedAt(fd, path);
  if (!at || !roots.some((root) => !escapes(relative(realRoot(root), at)))) {
    closeSync(fd);
    return "moved";
  }
  const stat = fstatSync(fd);
  return { fd, size: stat.size, isDirectory: stat.isDirectory(), at };
}

/**
 * `path`, resolved when it was checked (links followed), opened again as exactly that file: `moved` where what is opened
 * now is anywhere else, a folder on the way made a link since. For a path kept and read later, a picture `read` opened.
 */
export function openExactly(path: string): Beneath | "missing" | "moved" {
  const opened = openBeneath([path], path);
  if (typeof opened === "string") return opened;
  if (opened.at !== path) {
    closeSync(opened.fd);
    return "moved";
  }
  return opened;
}

/** `length` bytes from `start` (the rest of the file by default), read through the descriptor. */
export function readBeneath(opened: Beneath, start = 0, length = Math.max(0, opened.size - start)): Uint8Array {
  const bytes = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const got = readSync(opened.fd, bytes, read, length - read, start + read);
    if (got === 0) break;
    read += got;
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, read);
}

export function closeBeneath(opened: Beneath): void {
  closeSync(opened.fd);
}

/** The words a tool says of a file that moved while it was read: the same everywhere. */
export function movedWhileRead(shown: string): string {
  return `\`${shown}\` changed while it was read (a link put where it was), so it was not read. Read it again once it stays put.`;
}
