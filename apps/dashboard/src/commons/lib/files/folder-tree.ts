/**
 * A folder a person drops onto a listing or picks with Upload, read into what is sent: its files, each with the folders
 * it is in from the folder itself down (`sub`), which the daemon makes where they are missing. A folder with nothing in
 * it is not sent: the browser's picker names files only, and a drop is read the same way.
 *
 * A folder goes up whole or not at all, so what it may hold is counted before the first file is sent: at most
 * `FOLDER_MAX_FILES` files and `FOLDER_MAX_BYTES` together, each file within the daemon's own cap for one. Past that it
 * is said in words and nothing is sent: a folder of a project's dependencies dropped by mistake is tens of thousands
 * of requests. Reading a drop stops at the first file over the count, so such a folder is refused at once.
 */

import { formatBytes } from "@/commons/lib/format";

const FOLDER_MAX_FILES = 500;
const FOLDER_MAX_BYTES = 500 * 1024 * 1024;
/** How deep the daemon makes folders for one file (`MAKE_DEPTH`). */
const FOLDER_MAX_DEPTH = 32;

export interface Leaf {
  file: File;
  /** The folders it is in, from the folder uploaded down, `/` between them. */
  sub: string;
}

export interface Tree {
  /** The folder's own name: the first part of every `sub` in it. */
  name: string;
  leaves: Leaf[];
  bytes: number;
  /** Reading stopped: it holds more files than a folder goes up with. */
  over: boolean;
}

/** What a browser hands over for a dropped item (`webkitGetAsEntry`): a file, or a folder read a batch at a time. */
export interface DroppedEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (done: (file: File) => void, failed: (error: unknown) => void) => void;
  createReader?: () => { readEntries: (done: (entries: DroppedEntry[]) => void, failed: (error: unknown) => void) => void };
}

function add(tree: Tree, file: File, sub: string): void {
  if (tree.leaves.length >= FOLDER_MAX_FILES) {
    tree.over = true;
    return;
  }
  tree.leaves.push({ file, sub });
  tree.bytes += file.size;
}

async function walk(entry: DroppedEntry, sub: string, tree: Tree): Promise<void> {
  if (tree.over) return;
  if (entry.isFile) {
    add(tree, await new Promise<File>((done, failed) => entry.file!(done, failed)), sub);
    return;
  }
  const reader = entry.createReader!();
  // A reader hands a folder over in batches, an empty one last.
  for (;;) {
    const batch = await new Promise<DroppedEntry[]>((done, failed) => reader.readEntries(done, failed));
    if (batch.length === 0 || tree.over) return;
    for (const child of batch) await walk(child, child.isDirectory ? `${sub}/${child.name}` : sub, tree);
  }
}

const sorted = (tree: Tree): Tree => ({ ...tree, leaves: [...tree.leaves].sort((a, b) => `${a.sub}/${a.file.name}`.localeCompare(`${b.sub}/${b.file.name}`)) });

/** A dropped folder, read whole or until it is over the count. */
export async function readDropped(entry: DroppedEntry): Promise<Tree> {
  const tree: Tree = { name: entry.name, leaves: [], bytes: 0, over: false };
  await walk(entry, entry.name, tree);
  return sorted(tree);
}

/** The folders a folder picker handed over, by each file's path from the folder picked (`webkitRelativePath`). */
export function readPicked(files: readonly File[]): Tree[] {
  const trees = new Map<string, Tree>();
  for (const file of files) {
    const parts = file.webkitRelativePath.split("/");
    if (parts.length < 2) continue;
    const name = parts[0]!;
    const tree = trees.get(name) ?? { name, leaves: [], bytes: 0, over: false };
    trees.set(name, tree);
    add(tree, file, parts.slice(0, -1).join("/"));
  }
  return [...trees.values()].map(sorted);
}

/** Why a folder is not sent, in words for the page; null for one that goes. */
export function tooMuch(tree: Tree): string | null {
  const most = `A folder goes up with at most ${FOLDER_MAX_FILES} files and ${formatBytes(FOLDER_MAX_BYTES)} together. Upload it in parts.`;
  if (tree.over) return `${tree.name} holds more than ${FOLDER_MAX_FILES} files, so none of it was sent. ${most}`;
  if (tree.bytes > FOLDER_MAX_BYTES) return `${tree.name} is ${formatBytes(tree.bytes)}, so none of it was sent. ${most}`;
  if (tree.leaves.some((leaf) => leaf.sub.split("/").length > FOLDER_MAX_DEPTH)) return `${tree.name} goes more than ${FOLDER_MAX_DEPTH} folders deep, so none of it was sent.`;
  if (tree.leaves.length === 0) return `${tree.name} has no files in it, so there was nothing to send.`;
  return null;
}
