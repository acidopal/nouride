/**
 * A path looked up without holding the process: a folder on a drive that does not answer (a hard NFS mount gone, a USB
 * disk half unplugged) hangs `realpath` until it does, and a lookup made on the daemon's own thread held every
 * conversation that long. Asked of the system's own threads instead, and given up on after a time.
 */

import { readFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";

/**
 * Lookups given up on that still hang, by their path. Each holds one of the runtime's threads until its drive answers:
 * an agent naming several paths under a hung mount used the pool up, and every file operation of the daemon's waited.
 */
const hanging = new Map<number, string>();
let hangs = 0;
/** At most this many left hanging at once: past it a path is not looked up, and said not to answer. */
export const MOST_HANGING = 2;

/**
 * The mount `path` is under, by the text of the mount table alone (no mount point is touched, so a hung one holds
 * nothing here): a lookup under the same mount as one still hanging would hang beside it. Its first two folders where
 * there is no mount table to read (a Mac).
 */
export function placeOf(path: string, table: () => string = () => readFileSync("/proc/self/mountinfo", "utf8")): string {
  const at = resolve(path);
  let mounts: string[];
  try {
    // The fifth field, its spaces and the like written as octal escapes.
    mounts = table().split("\n").flatMap((line) => {
      const point = line.split(" ")[4];
      return point ? [point.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8)))] : [];
    });
  } catch {
    return at.split("/").slice(0, 3).join("/");
  }
  const under = mounts.filter((point) => point === "/" || at === point || at.startsWith(`${point}/`));
  return under.sort((a, b) => b.length - a.length)[0] ?? at.split("/").slice(0, 3).join("/");
}

/**
 * Whether `path`, or the nearest folder above it that is there, answered a lookup (`lookUp`) within `ms`. Not asked, and
 * false at once, where `MOST_HANGING` lookups still hang, or one under the same place as `path` does.
 */
export async function lookedUpWithin(path: string, ms: number, lookUp: (path: string) => Promise<unknown> = realpath): Promise<boolean> {
  if (hanging.size >= MOST_HANGING || [...hanging.values()].includes(placeOf(path))) return false;
  const look = (async () => {
    for (let at = resolve(path); ; at = dirname(at)) {
      try {
        await lookUp(at);
        return true;
      } catch (err) {
        const code = (err as { code?: string }).code;
        // Not there: the folder above it is what a lookup reaches. Anything else answered, which is all this asks.
        if ((code !== "ENOENT" && code !== "ENOTDIR") || at === dirname(at)) return true;
      }
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((done) => {
    timer = setTimeout(() => done(false), ms);
  });
  try {
    const answered = await Promise.race([look, late]);
    // Given up on: kept as hanging until it answers, whenever that is.
    if (!answered) {
      const id = (hangs += 1);
      hanging.set(id, placeOf(path));
      void look.finally(() => hanging.delete(id));
    }
    return answered;
  } finally {
    clearTimeout(timer);
  }
}
