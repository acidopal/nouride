import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderReach } from "../src/index.ts";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "folder-reach-"));
});
afterEach(() => {
  chmodSync(join(root), 0o700);
  rmSync(root, { recursive: true, force: true });
});

test("a folder is said apart: not there, a file, closed to this process, read only, or read and written", () => {
  mkdirSync(join(root, "open"));
  mkdirSync(join(root, "read"), { mode: 0o555 });
  mkdirSync(join(root, "home"), { mode: 0o750 });
  mkdirSync(join(root, "home", "projects"));
  writeFileSync(join(root, "file.txt"), "x");
  expect(folderReach(join(root, "nowhere"))).toBe("missing");
  expect(folderReach(join(root, "file.txt", "below"))).toBe("missing");
  expect(folderReach(join(root, "file.txt"))).toBe("file");
  expect(folderReach(join(root, "open"))).toBe("writable");
  // Root reads and writes past any mode, so the two below are this account's to say only where it is not root.
  if (process.getuid?.() === 0) return;
  expect(folderReach(join(root, "read"))).toBe("readable");
  // A folder behind a home this process may not pass is there, and closed: not "missing".
  chmodSync(join(root, "home"), 0o000);
  expect(folderReach(join(root, "home", "projects"))).toBe("closed");
  chmodSync(join(root, "home"), 0o700);
  chmodSync(join(root, "read"), 0o700);
});
