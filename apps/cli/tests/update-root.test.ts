/**
 * `nouride update` and what root installed (the root helper, the units), which an update never swaps.
 *
 * What is behind now stays behind after the update, so it is said before anything is taken, with its one way out; and
 * the swap's own note says what becomes of root's parts, whatever the daemon answered.
 */

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { Client } from "@nouride/cli-kit";
import { update } from "../src/commands/update.ts";

const INSTALL = { version: "0.9.0", edition: "basic", installDir: "/srv/nouride", supervisor: "systemd", compiled: true, platform: "linux", arch: "x64", musl: false };
const NEWER = { current: "0.9.0", latest: "v0.9.1", newer: true, publishedAt: null, notesUrl: null, plan: { can: true, from: "0.9.0", to: "v0.9.1", artifact: "nouride-linux-x64" } };
const ROOT = { message: "What root installed for Nouride is from an earlier release.", hint: "Re-run install.sh as root." };

function daemon(root?: typeof ROOT): Client & { lines: string[] } {
  const lines: string[] = [];
  spyOn(console, "log").mockImplementation((line?: unknown) => {
    lines.push(String(line ?? ""));
  });
  return {
    lines,
    get: async <T>() => ({ supported: true, install: INSTALL, check: NEWER, ...(root ? { root } : {}) }) as T,
    post: async <T>() => ({ note: "Replaced nouride. What root installed stays as it is.", to: "v0.9.1" }) as T,
  } as unknown as Client & { lines: string[] };
}

afterEach(() => {
  (console.log as unknown as { mockRestore?: () => void }).mockRestore?.();
});

const plain = (lines: string[]) => lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");

describe("nouride update and what root installed", () => {
  test("behind is said with its way out before the update is offered", async () => {
    const client = daemon(ROOT);
    await update(client, []);
    const said = plain(client.lines);
    expect(said).toContain(`! ${ROOT.message}\n  ${ROOT.hint}`);
    expect(said.indexOf(ROOT.message)).toBeLessThan(said.indexOf("0.9.0 → v0.9.1"));
  });

  test("nothing behind, nothing said of it", async () => {
    const client = daemon();
    await update(client, []);
    expect(plain(client.lines)).not.toContain("root installed");
  });

  test("after the swap, the daemon's note on root's parts is printed whole", async () => {
    const client = daemon(ROOT);
    await update(client, ["--start", "--no-then"]);
    expect(plain(client.lines)).toContain("✓ Replaced nouride. What root installed stays as it is.");
  });
});
