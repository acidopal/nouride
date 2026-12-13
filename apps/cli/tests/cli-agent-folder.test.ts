/**
 * `nouride agent folder rm` for a folder moved since it was given: where it is now (`--now-at`, a relative path read
 * from where the command runs) or that it is gone (`--gone`), sent with the folder; neither for `add` or `list`, and
 * not both. `list` names the way to take a moved one back.
 */

import { describe, expect, test } from "bun:test";
import type { Client } from "@nouride/cli-kit";
import { folderCommand } from "../src/commands/agent-folder.ts";

function fakeClient(folders: unknown[] = []): Client & { dels: string[] } {
  const dels: string[] = [];
  return {
    dels,
    get: async <T>() => ({ folders, kind: "users", editable: true }) as T,
    post: async <T>() => ({ ok: true, path: "/x", access: "write", said: "", opens: false, replaced: [] }) as T,
    del: async <T>(path: string) => {
      dels.push(path);
      return { ok: true, path: "/x", access: "write", said: "Nix no longer works in /home/peb/projects.", opens: false, replaced: [] } as T;
    },
  } as unknown as Client & { dels: string[] };
}

/** What a usage error ends with, instead of the process. */
async function refused(run: () => Promise<void>): Promise<boolean> {
  const exit = process.exit;
  process.exit = ((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as typeof process.exit;
  try {
    await run();
    return false;
  } catch (err) {
    return String(err).includes("exit");
  } finally {
    process.exit = exit;
  }
}

describe("nouride agent folder rm, for a folder moved", () => {
  test("--now-at sends where it is now, its full path; --gone says it was deleted", async () => {
    const client = fakeClient();
    await folderCommand(client, ["rm", "nix", "/home/peb/projects", "--now-at", "/home/peb/old projects"]);
    await folderCommand(client, ["rm", "--gone", "nix", "/home/peb/projects"]);
    await folderCommand(client, ["rm", "nix", "/home/peb/projects", "--now-at", "moved"]);
    await folderCommand(client, ["rm", "nix", "/mnt/usb/photos", "--drive-gone"]);
    expect(client.dels).toEqual([
      "/agents/nix/folders?path=%2Fhome%2Fpeb%2Fprojects&now-at=%2Fhome%2Fpeb%2Fold%20projects",
      "/agents/nix/folders?path=%2Fhome%2Fpeb%2Fprojects&gone=1",
      `/agents/nix/folders?path=%2Fhome%2Fpeb%2Fprojects&now-at=${encodeURIComponent(`${process.cwd()}/moved`)}`,
      "/agents/nix/folders?path=%2Fmnt%2Fusb%2Fphotos&drive-gone=1",
    ]);
  });

  test("both, neither value, or with add or list, is no request", async () => {
    const client = fakeClient();
    expect(await refused(() => folderCommand(client, ["rm", "nix", "/p", "--now-at", "/q", "--gone"]))).toBe(true);
    expect(await refused(() => folderCommand(client, ["rm", "nix", "/p", "--gone", "--drive-gone"]))).toBe(true);
    expect(await refused(() => folderCommand(client, ["add", "nix", "/p", "--drive-gone"]))).toBe(true);
    expect(await refused(() => folderCommand(client, ["rm", "nix", "/p", "--now-at"]))).toBe(true);
    expect(await refused(() => folderCommand(client, ["add", "nix", "/p", "--gone"]))).toBe(true);
    expect(await refused(() => folderCommand(client, ["list", "nix", "--now-at", "/q"]))).toBe(true);
    expect(client.dels).toEqual([]);
  });
});

describe("nouride agent folder list", () => {
  test("a folder on a drive not connected names the command line's way to let it go, the card's words beside it", async () => {
    const lines: string[] = [];
    const log = console.log;
    console.log = (...parts: unknown[]) => void lines.push(parts.join(" "));
    try {
      await folderCommand(fakeClient([{ path: "/mnt/usb/photos", access: "write", state: "offline", said: "/mnt/usb/photos is on a drive that is not connected now. If that drive is gone for good (it died, or was wiped), say so instead.", fix: null }]), ["list", "nix"]);
    } finally {
      console.log = log;
    }
    expect(lines.join("\n")).toContain("nouride agent folder rm nix /mnt/usb/photos (with --drive-gone if the drive is gone for good)");
  });
});
