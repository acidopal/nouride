/**
 * What this process's JavaScript heap holds, by kind, and a file of everything in it.
 *
 * The resident figure (`processMemory`) says how much the machine pays; it does not say who holds it. These two do
 * the next step: the engine's own counts of its heap, which are numbers and type names and nothing a conversation said,
 * and a snapshot a person can open in a browser's developer tools.
 */

import { heapStats } from "bun:jsc";
import { ensureDir, writeTextFileAtomic } from "./fs.ts";
import { join } from "./path.ts";

/** One kind of object the heap holds, as the engine names it (`Function`, `string`, `Promise`), and how many. */
export interface HeapType {
  type: string;
  count: number;
}

/** The heap's own statistics, in bytes and counts; `types` holds the most numerous kind first, as the engine lists them. */
export interface HeapReport {
  heapBytes: number;
  capacityBytes: number;
  extraBytes: number;
  objectCount: number;
  types: HeapType[];
}

/** The heap as the engine counts it now. No object's content is read: the engine keeps counts by type, and so does this. */
export function heapReport(): HeapReport {
  const stats = heapStats();
  // The engine lists its counts most numerous first; the route test holds that, since the table's top 25 rests on it.
  const types = Object.entries(stats.objectTypeCounts).map(([type, count]) => ({ type, count }));
  return { heapBytes: stats.heapSize, capacityBytes: stats.heapCapacity, extraBytes: stats.extraMemorySize, objectCount: stats.objectCount, types };
}

/**
 * Writes a snapshot of the heap to a file of its own under `folder`, and answers where and how big.
 *
 * The file holds the strings that were in memory, which is every conversation the daemon had open, so it is made
 * readable by its owner alone, in a folder of the same kind. The name carries the time, so a second snapshot is
 * another file rather than the first one overwritten.
 */
export async function writeHeapSnapshot(folder: string, now: Date = new Date()): Promise<{ path: string; bytes: number }> {
  ensureDir(folder, 0o700);
  const path = join(folder, `heap-${now.toISOString().replace(/[:.]/g, "-")}.heapsnapshot`);
  const snapshot = Bun.generateHeapSnapshot("v8");
  await writeTextFileAtomic(path, snapshot, { mode: 0o600 });
  return { path, bytes: Buffer.byteLength(snapshot) };
}
