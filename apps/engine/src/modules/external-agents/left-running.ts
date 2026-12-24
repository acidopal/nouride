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
 *
 * And everything left running, whichever conversation it was left in (`leftNow`): a mission's and another agent's ask
 * too, which have no chat of their own to be told in. The agents' page counted "1 background job" for them, and no page
 * had a row of it; the count and Helpers are read from this one list.
 */

import type { CommandUnder } from "@nouride/runtime";
import { clip } from "@nouride/shared";
import type { CliConnection } from "./connection.ts";
import { helpersIn, helpersOf, type HoldsHelpers, type OwnHelpers } from "./own-helpers.ts";
import { ownKey, type OwnChat } from "./own-words.ts";

/**
 * How long after its last command ended a CLI still counts as at work for a restart: what it says of the result comes
 * seconds later — Claude Code reads the output, then answers — and wakes the chat, which the restart then waits for. A
 * restart that looked in between cut the answer off (the live box, 0.8.6).
 */
export const REPORT_GRACE_MS = 30_000;
/** How long one reading of a CLI's commands is used again: a chat's live view asks every second or two. */
const LISTED_FOR_MS = 2_000;
/** A command's start as the process table says it is read to the second: a command the prompt started may read as begun a moment before it. */
const START_SLACK_MS = 1_000;
/** How long an ended prompt's time is kept at least, to tell whose a command begun then was. */
const PROMPTS_KEPT_MS = 60 * 60 * 1000;

/**
 * When a session was at work: a prompt of its, or its CLI going on by itself between prompts (`own`), which is known up
 * to when it was last heard and goes on in the turn or the prompt that takes it up.
 */
interface AtWork {
  key: string;
  from: number;
  to: number | null;
  own?: boolean;
}

/** Whether a time of a session's takes in a command begun `at`. */
const during = (one: AtWork, at: number): boolean => one.from - START_SLACK_MS <= at && (one.to === null || at <= one.to + START_SLACK_MS);

/** A command a session's prompt left running that still runs (`leftIn`, `leftNow`). */
export interface CommandLeft extends CommandUnder {
  agentId: string;
  /** The CLI that runs it, as people read its name. */
  cli: string;
  /** The conversation it was left running in. Absent where that cannot be told: it may be anybody's. */
  place?: OwnChat;
  /**
   * Set where it is no command but a helper the CLI started itself, at work in its background (`own-helpers.ts`): the
   * connector's id for it. Its `line` is what it was started for; it is no process, so its `group` says nothing.
   */
  helper?: string;
}

/**
 * What a CLI cannot be stopped under, as a conversation that waits for it is told: what it left running itself, by its
 * lines, and anything else as other work, a turn at work there too (`busy`). Another conversation's command is not for
 * this one to read.
 */
export function waitedFor(left: readonly CommandLeft[], busy: boolean, here: Partial<Pick<OwnChat, "gatewayId" | "chatId">>): string {
  const own = left.filter(({ place }) => place !== undefined && place.gatewayId === here.gatewayId && place.chatId === here.chatId);
  const lines = own.slice(0, 3).map(({ line }) => `\`${clip(line, 80)}\``).join(", ");
  const what = [
    ...(busy || left.length > own.length || own.length === 0 ? ["its other work"] : []),
    ...(own.length > 0 ? [`what it left running here (${lines}${own.length > 3 ? ", …" : ""})`] : []),
  ];
  return `${what.join(" and ")} ${what.length > 1 ? "are" : "is"} done`;
}

/** What a session's prompt left running, as its runner says it at the prompt's end (`LeftRunning.note`). */
export interface PromptLeft {
  cli: Pick<CliConnection, "pid"> & { helpers?: Pick<OwnHelpers, "running"> };
  /** The agent's own chat it answered; null for another agent's ask or a mission. */
  chat: OwnChat | null;
  /** How many things its CLI ran as the prompt began. */
  before: number;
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
  /** When each session was at work, by agent: a command begun while two of them were is neither's to show. */
  private readonly times = new Map<string, AtWork[]>();
  /** The conversation each session's prompt runs in, by session: an ask's and a mission's too. */
  private readonly places = new Map<string, OwnChat>();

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
      if (connection.pid === undefined || !this.atWork(agentId, this.commandsOf(connection), now)) return [];
      // Since its last word, the nearest the daemon knows to when it was left running.
      return [{ id: `cli:${agentId}`, command: `${agentId}'s ${connection.row.name}`, startedAt: connection.lastUsed }];
    });
  }

  /** Whether a CLI that runs `count` things now is at work, as a restart sees it: until `REPORT_GRACE_MS` past its last. */
  private atWork(agentId: string, count: number, now: number): boolean {
    if (count > 0) this.seen.set(agentId, now);
    else if (now - (this.seen.get(agentId) ?? -Infinity) > REPORT_GRACE_MS) {
      this.ended(agentId);
      return false;
    }
    return true;
  }

  /**
   * A session is at a prompt from `at`, or at a turn that takes up what its CLI goes on with by itself: then from when
   * it went on. In the conversation `place`; none for one that answers no conversation.
   */
  promptStarted(agentId: string, key: string, at: number, place?: Pick<OwnChat, "gatewayId" | "chatId">): void {
    const times = this.times.get(agentId) ?? [];
    // Kept past the hour while a session at work now began before it ended: a prompt of three hours is told at its end
    // which of its commands began beside another's.
    const kept = times.filter((one) => one.to === null || at - one.to < PROMPTS_KEPT_MS || times.some((open) => open.to === null && open.from - START_SLACK_MS <= one.to!));
    const last = kept.findLast((one) => one.key === key);
    // Only while every other session's time since is still kept.
    if (last?.own && at - last.from < PROMPTS_KEPT_MS) Object.assign(last, { to: null, own: false });
    else kept.push({ key, from: at, to: null });
    this.times.set(agentId, kept);
    if (place) this.places.set(key, { agentId, gatewayId: place.gatewayId, chatId: place.chatId });
    this.listed.clear();
  }

  /** What `promptStarted` began ended, at `at`. */
  promptEnded(agentId: string, key: string, at: number): void {
    const open = this.times.get(agentId)?.findLast((one) => one.key === key && one.to === null);
    if (open) open.to = at;
    // What it ran a moment ago may have ended with it: the next reading is a new one.
    this.listed.clear();
  }

  /** A session's CLI goes on by itself, with no prompt, heard at `at`: what it runs meanwhile is that session's. */
  wentOn(agentId: string, key: string, at: number): void {
    const times = this.times.get(agentId) ?? [];
    const last = times.findLast((one) => one.key === key);
    if (last?.own) return void (last.to = at);
    this.times.set(agentId, [...times, { key, from: at, to: at, own: true }]);
    // Something it left running has ended, as a rule: read again, so that it is not taken for still at work.
    this.listed.clear();
  }

  /**
   * A session's prompt ended with something of its CLI's still running. The commands that are its: begun during that
   * prompt, while no other session of the agent's was at work. One CLI process answers every chat of its agent: credited
   * to whichever prompt ended first, a command another chat's prompt started, its line and what it read, was shown in
   * this one.
   *
   * `chat`: the agent's own chat it answered, written down to be told if a stop cuts the command off, where this prompt
   * left one: it runs more than the `before` it ran as the prompt began, or one begun since. Null for an ask or a
   * mission, which tell their own.
   */
  note(agentId: string, key: string, { cli, chat, before }: PromptLeft): void {
    const count = this.commandsOf(cli);
    const times = this.times.get(agentId) ?? [];
    const prompt = times.findLast((one) => one.key === key);
    if (count === 0 || cli.pid === undefined || !prompt) return;
    const now = this.listedUnder(cli.pid);
    const mine = now.flatMap(({ group, startedAt }) =>
      startedAt !== null && during(prompt, startedAt) && !times.some((one) => one.key !== key && during(one, startedAt)) ? [group] : [],
    );
    this.groups.set(key, new Set([...this.stillOf(key, now), ...mine]));
    if (!chat || (count <= before && mine.length === 0)) return;
    this.left = { ...this.left, [key]: chat };
    this.file?.save(this.left);
  }

  /**
   * Whether something the CLI runs now may be a session's: closed, the session takes it with it. Only what is known to be
   * another's is not: left by that one, or begun while this one was not at work, within the hour every session's times
   * are kept for.
   */
  mayBeOf(agentId: string, key: string, cli: Pick<CliConnection, "pid"> & { helpers?: Pick<OwnHelpers, "sessions"> }, now: number): boolean {
    if (cli.pid === undefined) return false;
    if (cli.helpers?.sessions().some(([sessionId]) => ownKey(agentId, sessionId) === key)) return true;
    const own = (this.times.get(agentId) ?? []).filter((one) => one.key === key);
    return this.listedUnder(cli.pid).some(({ group, startedAt }) => {
      const whose = [...this.groups].find(([, groups]) => groups.has(group))?.[0];
      if (whose !== undefined) return whose === key;
      return startedAt === null || now - startedAt >= PROMPTS_KEPT_MS || own.some((one) => during(one, startedAt));
    });
  }

  /** Whether any session did (`has`). */
  get owing(): boolean {
    return [...Object.keys(this.left), ...this.groups.keys()].some((key) => this.has(key));
  }

  /** The commands a session left that are among `now`, what its CLI runs. */
  private stillOf(key: string, now: readonly CommandUnder[]): number[] {
    const groups = this.groups.get(key);
    return groups ? now.flatMap((command) => (groups.has(command.group) ? [command.group] : [])) : [];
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

  /**
   * Everything the CLIs run now that no turn is at: the commands their sessions left running and the helpers of their
   * own at work, each with the conversation it was left in where that is known.
   *
   * What nobody is known to have left is left out while it may be part of something else that is shown at work: of a
   * turn at its prompt now, or of a helper of the CLI's, which runs its own commands under the same process.
   */
  leftNow(running: ReadonlyMap<string, HoldsHelpers>, now: number): CommandLeft[] {
    return [...running].flatMap(([agentId, connection]) => {
      if (connection.pid === undefined) return [];
      const helpers = helpersOf(agentId, connection, (key) => this.places.get(key));
      const commands = this.listedNow(connection.pid, now);
      if (!this.atWork(agentId, commands.length + helpers.length, now)) return [];
      const others = [...(this.times.get(agentId) ?? []).flatMap((one) => (one.to === null ? [one.from] : [])), ...helpers.map((helper) => helper.startedAt ?? 0)];
      const maybeTheirs = (at: number | null) => others.some((from) => at === null || at >= from - START_SLACK_MS);
      const left = commands.flatMap((command): CommandLeft[] => {
        const key = [...this.groups].find(([, groups]) => groups.has(command.group))?.[0];
        if (key === undefined && maybeTheirs(command.startedAt)) return [];
        const place = key === undefined ? undefined : this.places.get(key);
        return [{ ...command, agentId, cli: connection.row.name, ...(place ? { place } : {}) }];
      });
      return [...left, ...helpers];
    });
  }

  private listedNow(pid: number, now: number): readonly CommandUnder[] {
    const last = this.listed.get(pid);
    if (last && now - last.at < LISTED_FOR_MS) return last.commands;
    const commands = this.listedUnder(pid);
    this.listed.set(pid, { at: now, commands });
    return commands;
  }

  /** Whether a session's prompt left a command running that its CLI has not reported on: ended, its word is seconds away. */
  has(key: string): boolean {
    return key in this.left || (this.groups.get(key)?.size ?? 0) > 0;
  }

  /**
   * The CLI said what came of what a session left running: a stop from here cuts nothing of it off. Not where more that
   * the session left still runs under `connection`: what it said was of another, and the rest is kept as it was.
   */
  reported(key: string, connection: Pick<CliConnection, "pid">, now: number): void {
    if (connection.pid !== undefined && this.groups.has(key) && this.stillOf(key, this.listedNow(connection.pid, now)).length > 0) return;
    this.drop((written) => written === key);
  }

  /** An agent's CLI runs no command now: nothing its sessions left running is left. */
  ended(agentId: string): void {
    const its = (key: string) => key.startsWith(`${agentId}|`);
    this.drop(its);
    const atWork = new Set((this.times.get(agentId) ?? []).flatMap((one) => (one.to === null ? [one.key] : [])));
    for (const key of this.places.keys()) if (its(key) && !atWork.has(key)) this.places.delete(key);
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
