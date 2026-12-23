/**
 * What the external agents' CLIs leave running in the background (0.8.6): a command a CLI started that goes on after
 * its prompt has ended (`commandsRunningUnder`), and the chat that is owed what came of it.
 *
 * A restart that is asked for waits for those commands as for a background job, and for half a minute past the last,
 * while the CLI says what came of it (`working`). A stop that does not wait — `now`, a crash — takes them with it: the
 * chat a prompt left one running in is written down as it happens, let go once the command ends or the CLI reports,
 * and what is still written at the next start wakes that chat (`interrupted`), as a job a restart killed wakes its
 * agent.
 *
 * And what those commands are, for their chat while they run (`leftIn`): its line and when it began, a row beside the
 * chat's other work. The CLI's own command is no job of Nouride's, and nothing but the agent's "Working" said it ran: a
 * download and a transcription Claude Code left at work after its answer went on for minutes unseen.
 */

import type { CommandUnder } from "@nouride/runtime";
import type { CliConnection } from "./connection.ts";
import { helpersIn, type HoldsHelpers, type OwnHelpers } from "./own-helpers.ts";
import type { OwnChat } from "./own-words.ts";

/**
 * How long after its last command ended a CLI still counts as at work for a restart: what it says of the result comes
 * seconds later — Claude Code reads the output, then answers — and wakes the chat, which the restart then waits for. A
 * restart that looked in between cut the answer off (the live box, 0.8.6).
 */
const REPORT_GRACE_MS = 30_000;
/** How long one reading of a CLI's commands is used again: a chat's live view asks every second or two. */
const LISTED_FOR_MS = 2_000;
/** A command's start as the process table says it is read to the second: a command the prompt started may read as begun a moment before it. */
const START_SLACK_MS = 1_000;
/** How long an ended prompt's time is kept, to tell whose a command begun then was. */
const PROMPTS_KEPT_MS = 60 * 60 * 1000;

/** A command a session's prompt left running that still runs, in its chat (`leftIn`). */
export interface CommandLeft extends CommandUnder {
  agentId: string;
  /** The CLI that runs it, as people read its name. */
  cli: string;
  /**
   * Set where it is no command but a helper the CLI started itself, at work in its background (`own-helpers.ts`): the
   * connector's id for it. Its `line` is what it was started for; it is no process, so its `group` says nothing.
   */
  helper?: string;
}

/** Where the chats are written: in the database, so a crash leaves them for the next start (`cliLeftRunningState`). */
export interface LeftRunningFile {
  load(): Record<string, OwnChat>;
  save(left: Record<string, OwnChat>): void;
}

export class LeftRunning {
  /** When each agent's CLI was last seen running a command of its own, by agent id. */
  private readonly seen = new Map<string, number>();
  /** The chats this process's CLIs left a command running in, by session (`ownKey`). */
  private left: Record<string, OwnChat> = {};
  /** What the last process left, and was stopped with: taken once, at the start. */
  private before: OwnChat[];
  /**
   * The commands each session's prompt left, by session: those that ran as it ended and no other session had left. Held
   * for this process alone: a stop ends them.
   */
  private readonly groups = new Map<string, Set<number>>();
  /** The last reading of each CLI's commands, by its pid. */
  private readonly listed = new Map<number, { at: number; commands: readonly CommandUnder[] }>();
  /** When each session's prompts ran, by agent: a command begun while two of them ran is neither's to show. */
  private readonly prompts = new Map<string, { key: string; from: number; to: number | null }[]>();

  constructor(
    private readonly file: LeftRunningFile | undefined,
    private readonly commandsUnder: (pid: number) => number,
    private readonly listedUnder: (pid: number) => readonly CommandUnder[] = () => [],
  ) {
    this.before = Object.values(file?.load() ?? {});
  }

  /** How many commands a CLI's process runs now, and helpers of its own at work in its background (`own-helpers.ts`). */
  commandsOf(connection: Pick<CliConnection, "pid"> & { helpers?: Pick<OwnHelpers, "running"> }): number {
    const pid = connection.pid;
    return pid === undefined ? 0 : this.commandsUnder(pid) + (connection.helpers?.running ?? 0);
  }

  /**
   * The CLIs a restart waits for, each as a job: one still running a command, or one whose last ended less than
   * `REPORT_GRACE_MS` ago. One with neither has nothing left running: what it was written down for is let go.
   */
  working(running: Iterable<[string, CliConnection]>, now: number): { id: string; command: string; startedAt: number }[] {
    return [...running].flatMap(([agentId, connection]) => {
      if (connection.pid === undefined) return [];
      if (this.commandsOf(connection) > 0) this.seen.set(agentId, now);
      else if (now - (this.seen.get(agentId) ?? -Infinity) > REPORT_GRACE_MS) {
        this.ended(agentId);
        return [];
      }
      // Since its last word, the nearest the daemon knows to when it was left running.
      return [{ id: `cli:${agentId}`, command: `${agentId}'s ${connection.row.name}`, startedAt: connection.lastUsed }];
    });
  }

  /** A session's prompt began, at `at`. */
  promptStarted(agentId: string, key: string, at: number): void {
    const kept = (this.prompts.get(agentId) ?? []).filter((prompt) => prompt.to === null || at - prompt.to < PROMPTS_KEPT_MS);
    this.prompts.set(agentId, [...kept, { key, from: at, to: null }]);
  }

  /** A session's prompt ended, at `at`. */
  promptEnded(agentId: string, key: string, at: number): void {
    const open = (this.prompts.get(agentId) ?? []).findLast((prompt) => prompt.key === key && prompt.to === null);
    if (open) open.to = at;
  }

  /**
   * A session's prompt, begun at `since`, left a command running in its chat, under `connection`'s CLI. The commands
   * that are its: begun during that prompt, while no other session of the agent's was at a prompt, and left by no other.
   * One CLI process answers every chat of its agent: credited to whichever prompt ended first, a command another chat's
   * prompt started, its line and what it read, was shown in this one.
   */
  note(key: string, chat: OwnChat, connection?: Pick<CliConnection, "pid">, since?: number): void {
    this.left = { ...this.left, [key]: chat };
    this.file?.save(this.left);
    if (connection?.pid === undefined || since === undefined) return;
    const others = new Set([...this.groups].flatMap(([at, groups]) => (at === key ? [] : [...groups])));
    const anotherAt = (at: number) => (this.prompts.get(chat.agentId) ?? []).some((prompt) => prompt.key !== key && prompt.from <= at + START_SLACK_MS && (prompt.to === null || at - START_SLACK_MS <= prompt.to));
    // Begun by a command above it that this prompt did not begin: that one's chat's, whichever it was.
    const olderAbove = (command: CommandUnder) => command.aboveAt !== undefined && (command.aboveAt === null || command.aboveAt < since - START_SLACK_MS);
    const mine = this.listedUnder(connection.pid).flatMap((command) =>
      others.has(command.group) || command.startedAt === null || command.startedAt < since - START_SLACK_MS || anotherAt(command.startedAt) || olderAbove(command) ? [] : [command.group],
    );
    this.groups.set(key, new Set([...(this.groups.get(key) ?? []), ...mine]));
  }

  /**
   * What the sessions of a chat left running that still runs: each command's line and start, with its agent and CLI.
   * After them, with `chatOf` (the chat a session answers), the helpers of the CLI's own at work in those sessions.
   */
  leftIn(running: ReadonlyMap<string, HoldsHelpers>, gatewayId: string, chatId: string, now: number, chatOf?: (key: string) => OwnChat | undefined): CommandLeft[] {
    const commands = Object.entries(this.left).flatMap(([key, chat]) => {
      const groups = this.groups.get(key);
      const connection = running.get(chat.agentId);
      if (chat.gatewayId !== gatewayId || chat.chatId !== chatId || !groups?.size || connection?.pid === undefined) return [];
      return this.listedNow(connection.pid, now).flatMap((command) => (groups.has(command.group) ? [{ ...command, agentId: chat.agentId, cli: connection.row.name }] : []));
    });
    return chatOf ? [...commands, ...helpersIn(running, chatOf, gatewayId, chatId)] : commands;
  }

  private listedNow(pid: number, now: number): readonly CommandUnder[] {
    const last = this.listed.get(pid);
    if (last && now - last.at < LISTED_FOR_MS) return last.commands;
    const commands = this.listedUnder(pid);
    this.listed.set(pid, { at: now, commands });
    return commands;
  }

  /** Whether a session's prompt left a command running that its CLI has not reported on. */
  has(key: string): boolean {
    return key in this.left;
  }

  /** The CLI said what came of what a session left running: a stop from here cuts nothing of it off. */
  reported(key: string): void {
    this.drop((written) => written === key);
  }

  /** An agent's CLI runs no command now: nothing its sessions left running is left. */
  ended(agentId: string): void {
    this.drop((written) => written.startsWith(`${agentId}|`));
  }

  /** The chats whose CLI's command the last process was stopped with, once each — taken at the start, to be told. */
  interrupted(): OwnChat[] {
    const chats = [...new Map(this.before.map((chat) => [`${chat.agentId}|${chat.gatewayId}|${chat.chatId}`, chat])).values()];
    this.before = [];
    this.file?.save(this.left);
    return chats;
  }

  private drop(done: (key: string) => boolean): void {
    for (const key of this.groups.keys()) if (done(key)) this.groups.delete(key);
    const kept = Object.entries(this.left).filter(([key]) => !done(key));
    if (kept.length === Object.keys(this.left).length) return;
    this.left = Object.fromEntries(kept);
    this.file?.save(this.left);
  }
}
