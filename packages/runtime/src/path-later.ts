/**
 * A path looked up without holding the process: a folder on a drive that does not answer (a hard NFS mount gone, a USB
 * disk half unplugged) hangs `realpath` until it does, and a lookup made on the daemon's own thread held every
 * conversation that long. Asked of the system's own threads instead, and given up on after a time.
 */

import { realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";

/** Whether `path`, or the nearest folder above it that is there, answered a lookup (`lookUp`) within `ms`. */
export async function lookedUpWithin(path: string, ms: number, lookUp: (path: string) => Promise<unknown> = realpath): Promise<boolean> {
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
    return await Promise.race([look, late]);
  } finally {
    clearTimeout(timer);
  }
}
