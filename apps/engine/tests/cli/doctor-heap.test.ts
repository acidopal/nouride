/**
 * `nouride doctor --heap`: the table it prints from what the daemon answers, the snapshot line, and the refusal of
 * `--snapshot` on its own. A client that answers from a table stands for the daemon; the route has its own test.
 */

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Client } from "@nouride/cli-kit";
import { plain } from "@nouride/cli-kit";
import { heapAsked, showHeap } from "@/cli/commands/doctor-heap.ts";

const MB = 1024 * 1024;
const types = Array.from({ length: 30 }, (_, at) => ({ type: `Kind${String(at).padStart(2, "0")}`, count: 100_000 - at * 1000 }));
const HEAP = { rssBytes: 120 * MB, heapBytes: 40 * MB, capacityBytes: 64 * MB, extraBytes: 8 * MB, objectCount: 1_234_567, types };

let lines: string[] = [];
let posted: string[] = [];
let spies: { mockRestore(): void }[] = [];

beforeEach(() => {
  lines = [];
  posted = [];
  spies = [spyOn(console, "log").mockImplementation(((line = "") => void lines.push(plain(String(line)))) as never)];
});
afterEach(() => spies.forEach((spy) => spy.mockRestore()));

const client = (): Client =>
  ({
    get: async (path: string) => (path === "/heap" ? HEAP : Promise.reject(new Error(`unexpected ${path}`))),
    post: async (path: string) => {
      posted.push(path);
      return { path: "/data/heap/heap-2026-01-01T00-00-00-000Z.heapsnapshot", bytes: 5 * MB };
    },
  }) as unknown as Client;

test("RSS, heap in use and capacity, and the 25 kinds holding the most objects, as a table", async () => {
  await showHeap(["--heap"], client());
  const out = lines.join("\n");
  expect(out).toContain("120.0MB");
  expect(out).toContain("40.0MB in use of 64.0MB");
  expect(out).toContain("1,234,567");
  expect(out).toContain("Kind00     100,000");
  expect(out).toContain("Kind24");
  expect(out).not.toContain("Kind25");
  expect(out).not.toContain("snapshot");
  expect(posted).toEqual([]);
});

test("--snapshot asks for the file, prints its path and size, and says it is private and holds the conversations", async () => {
  await showHeap(["--heap", "--snapshot"], client());
  expect(posted).toEqual(["/heap/snapshot"]);
  const out = lines.join("\n");
  expect(out).toContain("/data/heap/heap-2026-01-01T00-00-00-000Z.heapsnapshot (5.0MB)");
  expect(out).toContain("conversations among it");
  expect(out).toContain("private");
});

test("--snapshot without --heap is refused, not ignored, and either flag sends doctor here", async () => {
  const errors: string[] = [];
  spies.push(spyOn(console, "error").mockImplementation(((line = "") => void errors.push(String(line))) as never));
  spies.push(spyOn(process, "exit").mockImplementation((() => {
    throw new Error("exit");
  }) as never));
  await expect(showHeap(["--snapshot"], client())).rejects.toThrow("exit");
  expect(errors.join("\n")).toContain("--snapshot goes with --heap");
  expect(posted).toEqual([]);
  expect([heapAsked(["--heap"]), heapAsked(["--snapshot"]), heapAsked(["--fix"]), heapAsked([])]).toEqual([true, true, false, false]);
});
