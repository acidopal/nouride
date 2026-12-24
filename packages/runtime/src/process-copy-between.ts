/**
 * A file or a folder of one agent's own, copied into another agent's (`copyBetween`): read as the agent that has it
 * (`readUnder`) and written as the agent that gets it (`writeUnder`), each inside its own private folder. Neither is let
 * into the other's, and nothing lies on the way where a third could read it.
 *
 * Regular files alone go: a link is never followed and never made, so a copy holds nothing its giver could not read and
 * reaches nothing its receiver could not. A folder is built beside its place under a name of its own and moved there
 * whole, or in the parts asked for: the receiver never finds half of one, and what stood there goes only once the new
 * one stands.
 *
 * Where agents' commands run as the daemon's user the daemon does all of it itself, the same way.
 */

import { runCommand } from "./process.ts";
import { removeAsAgent } from "./process-agent-files.ts";
import { readUnder, type ReadOne } from "./process-read-under.ts";
import { writeUnder, type WriteUnderResult } from "./process-write-under.ts";

/** Something in an agent's private folder: `under` that folder, `path` in it, its parts joined with `/`. */
export interface AgentPlace {
  agent: string;
  under: string;
  path: string;
}

/** What is at a place as its agent sees it. `other`: a link, a socket, whatever is neither and is never copied. */
export type PlaceKind = "file" | "folder" | "missing" | "other";

export interface CopyBetween {
  from: AgentPlace;
  to: AgentPlace;
  /** Which files of a folder go, by their paths in it; every one where left out. */
  pick?: (files: string[]) => string[];
  /**
   * Of a folder that stands at `to` already, the parts the copy takes the place of, by their paths in it: the rest of
   * it stays. Left out, all of it is replaced. What `pick` lets through is in one of these.
   */
  parts?: readonly string[];
  /** Whether what stands at `to` may be written over. */
  replace: boolean;
}

/** Why nothing was copied; `file` names the one it stopped at. */
export type NotCopied = { why: "missing" | "exists" | "too-many" | "too-large" | "unreadable" | "unwritable"; file?: string };
export type CopiedBetween = { files: number; bytes: number } | NotCopied;

/** The most one copy holds: a folder of notes, or what keeps a browser signed in, is some tens of files and megabytes. */
export const COPY_HOLDS = { files: 5_000, megabytes: 256 };
const MOST_BYTES = COPY_HOLDS.megabytes * 1024 * 1024;
/** Files read by one command, then written side by side. */
const AT_ONCE = 8;
/** What a batch may hold in memory; a file past it is read alone. */
const BATCH_BYTES = 32 * 1024 * 1024;
const COMMAND = { cwd: "/", env: { PATH: "/usr/bin:/bin" }, timeoutMs: 60_000, maxOutputBytes: 4 * 1024 * 1024 };

const KINDS = 'for at; do if [ -L "$at" ]; then echo other; elif [ -f "$at" ]; then echo file; elif [ -d "$at" ]; then echo folder; elif [ -e "$at" ]; then echo other; else echo missing; fi; done';
const NAMES = 'cd "$1" 2>/dev/null && ls -A1';
const FILES = 'cd "$1" && find . -type f -print0';
/** The new folder (`$1`) into its place (`$2`), what stood there aside (`$3`) until it is in, and back if it does not go. */
const PLACE = `
if [ -e "$2" ] || [ -L "$2" ]; then
  [ "$4" = replace ] || exit 17
  rm -rf -- "$3" && mv -- "$2" "$3" || exit 1
fi
if mv -- "$1" "$2"; then rm -rf -- "$3" || true; else [ -e "$3" ] && mv -- "$3" "$2"; exit 1; fi`;
/**
 * The parts named after `$3` in the folder that stands (`$2`), replaced by those of the new one (`$1`): one the new one
 * has none of is gone. What they were is aside (`$3`) until all are in, and back where one does not go.
 */
const PLACE_PARTS = `
umask 077
new=$1 at=$2 old=$3; shift 3
swap() {
  from=$1 to=$2; shift 2
  for part; do
    [ -e "$from/$part" ] || [ -L "$from/$part" ] || continue
    mkdir -p -- "$to/$(dirname -- "$part")" && mv -- "$from/$part" "$to/$part" || return 1
  done
}
rm -rf -- "$old" && mkdir -- "$old" || exit 1
if ! swap "$at" "$old" "$@"; then swap "$old" "$at" "$@"; exit 1; fi
if ! swap "$new" "$at" "$@"; then swap "$at" "$new" "$@"; swap "$old" "$at" "$@"; exit 1; fi
rm -rf -- "$new" "$old" || true`;
/** `PLACE`'s exit code for a place that is taken and was not to be written over. */
const TAKEN = 17;

const full = (place: AgentPlace): string => `${place.under}/${place.path}`;

async function asAgent(agent: string, script: string, ...args: string[]) {
  return await runCommand(["sh", "-c", script, "sh", ...args], { ...COMMAND, agent });
}

/** What is at each place, in the order given, looked at as its agent: one command for each agent. */
export async function kindsAt(places: readonly AgentPlace[]): Promise<PlaceKind[]> {
  const kinds = new Map<AgentPlace, PlaceKind>();
  await Promise.all(
    [...Map.groupBy(places, (place) => place.agent)].map(async ([agent, theirs]) => {
      const said = (await asAgent(agent, KINDS, ...theirs.map(full))).stdout.split("\n");
      for (const [index, place] of theirs.entries()) {
        const kind = said[index];
        kinds.set(place, kind === "file" || kind === "folder" || kind === "missing" ? kind : "other");
      }
    }),
  );
  return places.map((place) => kinds.get(place)!);
}

/** What is at `place`, looked at as its agent. */
export async function kindAt(place: AgentPlace): Promise<PlaceKind> {
  return (await kindsAt([place]))[0]!;
}

/** The names in a folder as its agent sees them; none where there is no such folder. */
export async function namesAt(place: AgentPlace): Promise<string[]> {
  const listed = await asAgent(place.agent, NAMES, full(place));
  return listed.exitCode === 0 ? listed.stdout.split("\n").filter(Boolean) : [];
}

/** The regular files of a folder by their paths in it, as its agent sees them, links left out; or why they cannot be told. */
export async function filesAt(place: AgentPlace): Promise<string[] | NotCopied> {
  const listed = await asAgent(place.agent, FILES, full(place));
  if (listed.truncated) return { why: "too-many" };
  if (listed.exitCode !== 0) return { why: "unreadable" };
  return listed.stdout.split("\0").filter(Boolean).map((file) => file.replace(/^\.\//, ""));
}

/** The folder a path is in, and its name there. */
function split(path: string): { folder: string; name: string } {
  const at = path.lastIndexOf("/");
  return { folder: path.slice(0, Math.max(at, 0)), name: path.slice(at + 1) };
}

const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });

/** `ask.from` copied to `ask.to`: how much went, or why nothing did, `to` then as it was. */
export async function copyBetween(ask: CopyBetween): Promise<CopiedBetween> {
  const kind = await kindAt(ask.from);
  if (kind === "file") return await copyFile(ask);
  return kind === "folder" ? await copyFolder(ask) : { why: kind === "missing" ? "missing" : "unreadable" };
}

async function copyFile({ from, to, replace }: CopyBetween): Promise<CopiedBetween> {
  const read = (await readUnder(from.agent, { under: from.under, paths: [from.path], maxBytes: MOST_BYTES }))[0]!;
  if ("why" in read) return notRead(read, from.path);
  const { folder, name } = split(to.path);
  const wrote = await write(to, folder, name, read.bytes, replace);
  return notWritten(wrote, to.path) ?? { files: 1, bytes: read.bytes.length };
}

async function copyFolder({ from, to, pick, parts, replace }: CopyBetween): Promise<CopiedBetween> {
  const all = await filesAt(from);
  if ("why" in all) return all;
  const files = pick ? pick(all) : all;
  if (files.length > COPY_HOLDS.files) return { why: "too-many" };
  // A name that is no UTF-8 reads back as another, and its file would be left out with nothing said.
  const garbled = files.find((file) => file.includes("\uFFFD"));
  if (garbled) return { why: "unreadable", file: garbled };

  const { folder, name } = split(to.path);
  const beside = (what: string) => `${folder ? `${folder}/` : ""}.${name}.${what}`;
  const fresh = beside("new");
  await clear(to, fresh);
  let bytes = 0;
  let failed: NotCopied | null = files.length === 0 ? { why: "missing" } : null;
  for (let at = 0; at < files.length && !failed; at += AT_ONCE) {
    const batch = files.slice(at, at + AT_ONCE);
    const read = await readBatch(from, batch, MOST_BYTES - bytes);
    bytes += read.reduce((sum, one) => sum + ("bytes" in one ? one.bytes.length : 0), 0);
    const went = await Promise.all(batch.map((file, index) => copyOne(to, fresh, file, read[index]!)));
    failed = bytes > MOST_BYTES ? { why: "too-large" } : (went.find((one) => one !== null) ?? null);
  }
  if (!failed) {
    const folders = [`${to.under}/${fresh}`, full(to), `${to.under}/${beside("old")}`];
    const into = parts && replace && (await kindAt(to)) === "folder";
    const placed = await (into ? asAgent(to.agent, PLACE_PARTS, ...folders, ...parts) : asAgent(to.agent, PLACE, ...folders, replace ? "replace" : "new"));
    if (placed.exitCode === 0) return { files: files.length, bytes };
    failed = { why: placed.exitCode === TAKEN ? "exists" : "unwritable" };
  }
  await clear(to, fresh);
  return failed;
}

/** Half a copy out of the way, one left by a daemon that was stopped too. One that will not go fails the write after it. */
async function clear(to: AgentPlace, fresh: string): Promise<void> {
  await removeAsAgent(to.agent, `${to.under}/${fresh}`).catch(() => undefined);
}

/** A batch read by one command; a file it had no room for is read again alone, up to what the whole copy may still hold. */
async function readBatch(from: AgentPlace, files: string[], left: number): Promise<ReadOne[]> {
  const paths = files.map((file) => `${from.path}/${file}`);
  const read = await readUnder(from.agent, { under: from.under, paths, maxBytes: Math.min(BATCH_BYTES, left) });
  for (const [index, one] of read.entries()) {
    if ("why" in one && one.why === "too-large") read[index] = (await readUnder(from.agent, { under: from.under, paths: [paths[index]!], maxBytes: left }))[0]!;
  }
  return read;
}

/** One file of a folder into the new one; null once written, and where it was gone by the time it was read. */
async function copyOne(to: AgentPlace, fresh: string, file: string, read: ReadOne): Promise<NotCopied | null> {
  if ("why" in read) return read.why === "missing" ? null : notRead(read, file);
  const { folder, name } = split(file);
  return notWritten(await write(to, folder ? `${fresh}/${folder}` : fresh, name, read.bytes, false), file);
}

/** Its owner's alone, and so are the folders made on the way: what is copied was its giver's own. */
async function write(to: AgentPlace, folder: string, name: string, bytes: Uint8Array, replace: boolean): Promise<WriteUnderResult> {
  return await writeUnder(to.agent, { under: to.under, at: "", ...(folder ? { make: folder } : {}), name, mode: 0o600, replace, maxBytes: MOST_BYTES }, streamOf(bytes));
}

function notRead(read: Extract<ReadOne, { why: string }>, file: string): NotCopied {
  return { why: read.why === "missing" || read.why === "too-large" ? read.why : "unreadable", file };
}

function notWritten(wrote: WriteUnderResult, file: string): NotCopied | null {
  if ("written" in wrote) return null;
  return { why: "exists" in wrote ? "exists" : "unwritable", file };
}
