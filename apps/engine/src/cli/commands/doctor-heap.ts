import { BOLD, DIM, emit, fail, hasFlag, RESET, say, type Client } from "@nouride/cli-kit";
import { formatBytes } from "@nouride/shared";
import { connect } from "@/cli/connect.ts";

/** What `GET /heap` answers: numbers and the engine's names for kinds of object, never an object's content. */
interface HeapAnswer {
  rssBytes: number;
  heapBytes: number;
  capacityBytes: number;
  extraBytes: number;
  objectCount: number;
  types: { type: string; count: number }[];
}

/** How many kinds of object the table lists: the ones holding the most objects, which is where a leak shows first. */
const TOP_TYPES = 25;

/**
 * `nouride doctor --heap`: what the running daemon's memory is made of, as a table. With `--snapshot` it also asks the
 * daemon for a file of the whole heap and says where it is. Asks the daemon, since the heap is that process's own, so
 * it needs the daemon up and an admin's token, which a plain `doctor` does not.
 */
export async function showHeap(args: string[], client?: Client): Promise<void> {
  if (!hasFlag(args, "--heap")) fail("--snapshot goes with --heap", "`nouride doctor --heap --snapshot`");
  const daemon = client ?? (await connect());
  const heap = await daemon.get<HeapAnswer>("/heap");
  say(`${BOLD}the daemon's memory${RESET}`);
  say();
  say(`  ${DIM}resident${RESET}   ${formatBytes(heap.rssBytes)}`);
  say(`  ${DIM}heap${RESET}       ${formatBytes(heap.heapBytes)} in use of ${formatBytes(heap.capacityBytes)}, and ${formatBytes(heap.extraBytes)} held outside it`);
  say(`  ${DIM}objects${RESET}    ${heap.objectCount.toLocaleString("en-US")}`);
  say();
  const shown = heap.types.slice(0, TOP_TYPES);
  const width = Math.max(4, ...shown.map((row) => row.type.length));
  say(`  ${DIM}${"type".padEnd(width)}  ${"objects".padStart(10)}${RESET}`);
  for (const row of shown) say(`  ${row.type.padEnd(width)}  ${row.count.toLocaleString("en-US").padStart(10)}`);
  const snapshot = hasFlag(args, "--snapshot") ? await daemon.post<{ path: string; bytes: number }>("/heap/snapshot") : null;
  if (snapshot) {
    say();
    say(`  snapshot   ${snapshot.path} (${formatBytes(snapshot.bytes)})`);
    say(`  ${DIM}It holds what was in memory, conversations among it, and is private: keep it off a shared folder and delete it when done.${RESET}`);
  }
  emit({ ...heap, types: shown, ...(snapshot ? { snapshot } : {}) });
}

/** Whether `doctor` was asked about the heap, which it answers instead of its checks; `--snapshot` alone is refused by `showHeap`. */
export function heapAsked(args: string[]): boolean {
  return hasFlag(args, "--heap") || hasFlag(args, "--snapshot");
}
