/**
 * What a test that weighs a folder waits on: the filesystem's own count of what the test just wrote.
 *
 * `du` reads how many blocks a file holds, and not every filesystem knows that as the write returns. One that writes
 * its blocks out in rounds says next to nothing until the round a file is in has gone, some seconds later; one that
 * packs what it stores never counts a run of one letter in full. So a file weighed here is `bytesOf` (bytes nothing
 * packs), and its weight is asked again until it is counted.
 */

import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { runCommand } from "@nouride/runtime";
import { eventually } from "../helpers.ts";

/** A file's content of this many bytes that takes as many on any disk. */
export const bytesOf = (count: number): Uint8Array => randomBytes(count);

/** `ask`ed again, one ask at a time, until `counted` holds of its answer; that answer. */
export async function onceCounted<T>(ask: () => Promise<T>, counted: (answer: Awaited<T>) => boolean): Promise<Awaited<T>> {
  let answer = await ask();
  let asking = false;
  const again = async (): Promise<void> => {
    asking = true;
    answer = await ask();
    asking = false;
  };
  await eventually(
    () => {
      if (counted(answer)) return true;
      if (!asking) void again();
      return false;
    },
    20_000,
    "the filesystem's count of what was written",
  );
  return answer;
}

/** What `path` takes on disk now, as `du` counts it. */
export async function onDisk(path: string): Promise<number> {
  const done = await runCommand(["du", "-sk", "--", path], { cwd: dirname(path), timeoutMs: 10_000, maxOutputBytes: 4096, env: { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" } });
  return Number(done.stdout.split("\t")[0]) * 1024;
}
