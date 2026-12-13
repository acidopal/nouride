/**
 * The commands a long-lived process started that still run: Linux reads `/proc`, macOS asks `ps`.
 *
 * Exists for two things. Whether an external agent's coding CLI with no prompt running is idle: Claude Code runs a
 * command left "in the background" in a shell that leads a session of its own, under its own process, and it goes on
 * after the prompt that started it has ended (measured on the box, 2026-10-28: `claude` → `bash` with its own sid →
 * `sleep`). The idle sweep stopped the CLI five minutes after its last prompt, and the command with it. A process the
 * CLI runs in its own session is not counted. And what such a command is, for the chat it was left running in: its
 * line and when it began, where nothing else said it ran but the agent's "Working".
 *
 * Nothing on another system, or where nothing can be read: the caller then goes by the time alone, as before.
 */

import { listDir, readTextFileSync } from "./fs.ts";
import { commandGroupOf } from "./process-agents.ts";
import { systemProgram } from "./process-shell.ts";

/** How far up a command's parents are followed to the process: a shell, a wrapper, the command — never this many. */
const MAX_DEPTH = 32;
/** `/proc`'s clock ticks a second (`USER_HZ`), 100 on every architecture Linux runs on. */
const TICKS_A_SECOND = 100;

/** A command a process started that still runs: the process leading it, its line for a person, when it began. */
export interface CommandUnder {
  group: number;
  line: string;
  /** Milliseconds since the epoch; null where the system did not say. */
  startedAt: number | null;
  /**
   * When the nearest command above it began, where one leads its own group between it and the root: one begun by a
   * command another chat left running, not by this chat's prompt.
   */
  aboveAt?: number | null;
}

/** One process as the listing reads it. `leads`: it leads a session (Linux) or a process group (macOS) of its own. */
interface Listed {
  pid: number;
  parent: number;
  leads: boolean;
  startedAt: number | null;
  line: () => string;
}

/** How many processes under `pid` lead a session of their own: the commands it started, still running. */
export function commandsRunningUnder(pid: number): number {
  return commandsListedUnder(pid).length;
}

/** The commands under `pid` that still run, each with its line and start (`CommandUnder`). */
export function commandsListedUnder(pid: number): CommandUnder[] {
  const listed = process.platform === "linux" ? fromProc() : process.platform === "darwin" ? fromPs(psListing()) : [];
  return commandsAmong(listed, commandGroupOf(pid));
}

/** The leaders among `listed` with `root` up their parents: the commands it started. */
function commandsAmong(listed: Listed[], root: number): CommandUnder[] {
  const parents = new Map(listed.map((one) => [one.pid, one.parent]));
  const byPid = new Map(listed.map((one) => [one.pid, one]));
  const commands: CommandUnder[] = [];
  for (const one of listed) {
    if (!one.leads || one.pid === root) continue;
    let at = parents.get(one.pid);
    let above: Listed | undefined;
    for (let depth = 0; at !== undefined && at > 1 && depth < MAX_DEPTH; depth += 1) {
      if (at === root) {
        commands.push({ group: one.pid, line: commandLine(one.line()), startedAt: one.startedAt, ...(above ? { aboveAt: above.startedAt } : {}) });
        break;
      }
      const there = byPid.get(at);
      if (!above && there?.leads) above = there;
      at = parents.get(at);
    }
  }
  return commands;
}

/**
 * A command's line as a person would read it. Claude Code runs a command in a shell that first reads its own snapshot of
 * the person's shell, then `eval '<the command>'`: the command is that, its quotes as the agent wrote them.
 */
function commandLine(line: string): string {
  const evaled = / eval '((?:[^']|'\\'')*)'/.exec(line);
  return (evaled ? evaled[1]!.replace(/'\\''/g, "'") : line).replace(/\s+/g, " ").trim();
}

function fromProc(): Listed[] {
  const boot = bootedAt();
  const listed: Listed[] = [];
  for (const entry of listDir("/proc")) {
    if (!/^\d+$/.test(entry.name)) continue;
    const stat = readOrNull(`/proc/${entry.name}/stat`);
    if (!stat) continue;
    // `comm` sits in parentheses and may hold spaces or parentheses itself: count from the last `)`. What follows is
    // state, ppid, pgrp, session, … with the start time at 19 (the file's 22nd field), in ticks since the boot.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    // A command that ended and was not reaped yet is not running: a zombie, `Z`.
    if (fields[0] === "Z") continue;
    const pid = Number(entry.name);
    const ticks = Number(fields[19]);
    listed.push({
      pid,
      parent: Number(fields[1]),
      leads: Number(fields[3]) === pid,
      startedAt: boot !== null && Number.isFinite(ticks) ? boot + Math.round((ticks / TICKS_A_SECOND) * 1000) : null,
      line: () => (readOrNull(`/proc/${pid}/cmdline`) ?? "").replace(/\0/g, " "),
    });
  }
  return listed;
}

/** When this machine booted, from `/proc/stat`'s `btime`, in milliseconds since the epoch; null where unread. */
function bootedAt(): number | null {
  const seconds = /^btime (\d+)$/m.exec(readOrNull("/proc/stat") ?? "")?.[1];
  return seconds ? Number(seconds) * 1000 : null;
}

function psListing(): string {
  try {
    return new TextDecoder().decode(Bun.spawnSync([systemProgram("ps"), "-axo", "pid=,ppid=,pgid=,stat=,lstart=,command="]).stdout);
  } catch {
    return "";
  }
}

/**
 * `ps -axo pid=,ppid=,pgid=,stat=,lstart=,command=` read: `  123   120   123 Ss   Sat Nov 21 20:11:02 2026 bash -c …`,
 * the start five words. macOS keeps no session leader's id to read, so a command is one that leads its process group,
 * as a shell started in a session of its own does.
 */
function fromPs(text: string): Listed[] {
  return text.split("\n").flatMap((row) => {
    const cells = row.trim().split(/\s+/);
    if (cells.length < 10 || cells[3]!.startsWith("Z")) return [];
    const pid = Number(cells[0]);
    const started = Date.parse(cells.slice(4, 9).join(" "));
    const line = cells.slice(9).join(" ");
    return Number.isInteger(pid) ? [{ pid, parent: Number(cells[1]), leads: Number(cells[2]) === pid, startedAt: Number.isFinite(started) ? started : null, line: () => line }] : [];
  });
}

/** The commands under `root` in a `ps` listing (`fromPs`): what macOS answers, read the same way on any system. */
export function commandsInPs(text: string, root: number): CommandUnder[] {
  return commandsAmong(fromPs(text), root);
}

/** A process can exit between the listing and the read; that is not an error here. */
function readOrNull(path: string): string | null {
  try {
    return readTextFileSync(path);
  } catch {
    return null;
  }
}
