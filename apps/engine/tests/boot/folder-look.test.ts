/**
 * The root helper's `look`, which a file tool's folder question is put with (`tools/folder-ask.ts`): asked before the
 * gate as a command that runs beside everything else, and stopped at its limit. Run to its end inside the gate, a
 * folder under a mount that hangs held every conversation of the daemon for as long as the lookup waited.
 */

import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { helperLook } from "@/boot/agent-folders.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A stand-in for the helper's binary: `body` as a shell script, whatever it is asked. */
function helper(body: string): string {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "folder-look-"));
  dirs.push(dir);
  const binary = join(dir, "nouride-run");
  writeFileSync(binary, `#!/bin/sh\n${body}\n`);
  chmodSync(binary, 0o755);
  return binary;
}

const users = (binary: string) => ({ through: "socket" as const, binary, socket: "/run/nouride-run.sock", folders: { workspace: "/w", reads: [] } });

test("a look that does not answer in time is no folder to ask for, and nothing waits on it meanwhile", async () => {
  const look = helperLook(users(helper("sleep 5")) as never, 400);
  let ticks = 0;
  const ticking = setInterval(() => (ticks += 1), 20);
  const started = Date.now();
  const found = await look("nix", "/mnt/hung/projects/a.txt");
  clearInterval(ticking);
  expect(found).toEqual({ how: "refused", why: "Looking for the folder /mnt/hung/projects/a.txt is in took more than 0.4 seconds, so it is not asked for: a drive there may not be answering." });
  expect(Date.now() - started).toBeLessThan(3_000);
  // The daemon went on while it waited: a timer of its own fired, again and again.
  expect(ticks).toBeGreaterThan(5);
});

test("a look that answers is read as the helper's answer", async () => {
  const look = helperLook(users(helper("printf 'folder=/home/peb/projects\\nhas=-\\n'")) as never, 2_000);
  expect(await look("nix", "/home/peb/projects/a.txt")).toEqual({ how: "folder", folder: "/home/peb/projects", has: null });
});
