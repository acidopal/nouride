/**
 * The sessions a conversation leaves behind as its agent moves to another account (`processes.ts`).
 *
 * A conversation goes on in the new process with all it held: its session is closed in the old one and opened again in the
 * new, from the folder both read. Not one that left a command running: its CLI ends a session's commands as it closes it
 * (measured on Claude Code), so that one stays open where it is, and the conversation goes on in a copy. Opened in both,
 * it lost what the new process had written once the old one wrote after it (measured too).
 *
 * What comes of the command is then said where no turn goes, and on an account at its limit all that is said is the
 * limit's own sentence. So the conversation is told that it ended, with what was said, and looks for itself: in its next
 * prompt, or in the turn its chat is woken for (`own-words.ts`). And where its CLI said nothing of it, once the process it
 * ran in has ended: a CLI may say nothing by itself, or be stopped first, and the conversation was told to wait for word.
 */

import { clip, createLogger } from "@nouride/shared";
import type { CliConnection } from "./connection.ts";
import { ownKey, readUnseen, type OwnWords } from "./own-words.ts";
import type { CliProcess, CliProcesses } from "./processes.ts";
import type { UpdateReader } from "./updates.ts";

const log = createLogger("external-agents");

/** The most of what was said that the conversation is told: a report's length. */
const SAID_CHARS = 4_000;

/** The first prompt after the move opens with this: a CLI's own words to a copy are that the work belongs to the original. */
const GOES_ON =
  "[Nouride: your account changed, and this session goes on from the one you had there. Anything you left running in the background " +
  "was not stopped: it goes on, and you are told here once it has ended. Do not start it again, and do not wait for it.]\n\n";

/** `said`: what its CLI said of it, masked. Null once that has ended with no word of one: there may have been none, or another session's. */
const ended = (said: string | null): string =>
  (said === null
    ? "[Nouride: nothing you left running in the background before your account changed runs any more. "
    : `[Nouride: something you left running in the background before your account changed has ended. ${said ? `Of it, this was said there: "${clip(said, SAID_CHARS)}" ` : ""}`) +
  "Look at what it left yourself, its output or its log, and go on from what came of it.]\n\n";

/** The message of a turn started for it: what it is about, the prompt opens with (`opening`). */
export const TELL_WHAT_CAME = "[Nouride: this turn was started for what you left running, which has ended. Look at what came of it, and tell the person.]";

/** A session left behind, and what its conversation knows of it. */
interface LeftBehind {
  sessionId: string;
  /** The process it was left open in; null once that has ended, or for one closed there whose last words are to be told. */
  process: CliProcess | null;
  /** What it said since, still to be told; null for nothing. */
  said: string | null;
  /** The conversation was told that what it left goes on. */
  told: boolean;
}

export class MovedSessions {
  /** By conversation (its agent's id and its key), until it has been told what came of each. */
  private readonly by = new Map<string, LeftBehind[]>();

  constructor(
    private readonly processes: CliProcesses,
    private readonly words: OwnWords,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Whether a conversation's session still owes it something of its own: words it said by itself that no turn has
   * read, or a command that may be its own and still runs. Closed, the words go with it and the CLI ends the command, so
   * it is let go for other instructions only at a turn where it owes nothing, nor is there one it left behind to tell of.
   */
  owes(agentId: string, key: string): boolean {
    const at = this.processes.holding(agentId, key);
    const sessionId = at?.cli.sessionOf(key);
    return this.behind(agentId, key).length > 0 || (at !== undefined && sessionId !== undefined && this.owed(at, sessionId));
  }

  private owed(at: CliProcess, sessionId: string): boolean {
    const own = ownKey(at.cli.agentId, sessionId);
    return this.words.unread(own) || at.left.mayBeOf(at.cli.agentId, own, at.cli, this.now());
  }

  /** Whether something is still to come of a session left where it is: the same, a command its CLI has not said the end of yet, or its process's own end. */
  private open(at: CliProcess, sessionId: string): boolean {
    return at.cli.closed !== null || this.owed(at, sessionId) || at.left.has(ownKey(at.cli.agentId, sessionId));
  }

  /**
   * A conversation about to go on in `to`: the session it has open in another process is closed there, or left to what
   * it still has running. Whether it is the second, so that it goes on in a copy; false where it has none open elsewhere.
   */
  into(to: CliConnection, key: string): boolean {
    const from = this.processes.running(to.agentId).find((one) => one.cli !== to && one.cli.sessionOf(key) !== undefined);
    const sessionId = from?.cli.sessionOf(key);
    if (!from || sessionId === undefined) return false;
    const copy = this.open(from, sessionId);
    if (copy) {
      from.cli.part(key);
      this.keep(to.agentId, key, sessionId, from);
    } else from.cli.forget(key);
    log.info("a conversation goes on in its agent's CLI on another account", { agent_id: to.agentId, session: sessionId, left_open: copy });
    return copy;
  }

  /**
   * A process about to be stopped for another account, where its CLI runs on one at a time: what was said there by itself
   * that no turn has read goes with its conversation, told in its next prompt.
   */
  stops(from: CliProcess): void {
    const { agentId, sessions } = from.cli;
    for (const [key, sessionId] of sessions) if (this.words.unread(ownKey(agentId, sessionId))) this.take(agentId, this.keep(agentId, key, sessionId, null));
  }

  /**
   * What a conversation's next prompt opens with, of the sessions it left behind: that what it left goes on, or that it
   * has ended and what was said of it, by `mask` as the turn keeps what a CLI says. Told once the CLI answered that prompt.
   */
  opening(agentId: string, key: string, mask: (said: string) => string): { text: string; answered: () => void } | null {
    const all = this.behind(agentId, key);
    for (const one of all) {
      if (one.process && one.process.cli.closed !== null) one.process = null;
      // What its CLI is still saying is left to be told whole: told in part, the session would be closed under the rest. Not
      // where the conversation is in that same session: its prompt would say it as the first of its own answer.
      if (one.process === null || this.isIn(agentId, key, one) || this.words.saidAll(ownKey(agentId, one.sessionId))) this.take(agentId, one);
    }
    const over = all.flatMap((one) => (one.said !== null || one.process === null ? [ended(one.said && mask(one.said))] : []));
    const goesOn = all.some((one) => !one.told && one.process !== null && this.open(one.process, one.sessionId));
    return goesOn || over.length > 0 ? { text: (goesOn ? GOES_ON : "") + over.join(""), answered: () => this.answered(agentId, key) } : null;
  }

  /**
   * Where a conversation woken for what its CLI said by itself has it. The process its session is in, for the turn to
   * follow it there. `told`: its next prompt opens with it (`opening`), since it was said in a session it left behind, or
   * on an account at its limit (`spent`); waited for until the CLI has said all of it. Null: a prompt read it meanwhile.
   */
  async spoke(agentId: string, key: string, spent: (process: CliProcess) => boolean, signal?: AbortSignal): Promise<CliProcess | "told" | null> {
    const live = this.processes.holding(agentId, key);
    const sessionId = live?.cli.sessionOf(key);
    // Said in the one it is in now. With a CLI that copies no session, the one left behind has the same id, and its words.
    const own = sessionId !== undefined && !this.behind(agentId, key).some((one) => one.sessionId === sessionId) && this.words.unread(ownKey(agentId, sessionId));
    if (live && own && !spent(live)) return live;
    if (live && own) await this.whole(this.keep(agentId, key, sessionId, null), live.cli, signal);
    for (const one of this.behind(agentId, key)) if (one.process) await this.whole(one, one.process.cli, signal);
    return this.behind(agentId, key).some((one) => one.said !== null) ? "told" : null;
  }

  /** A conversation ended: the sessions it left behind end with it, and what they left running. */
  forget(agentId: string, key: string): void {
    for (const one of this.behind(agentId, key)) this.letGo(agentId, key, one);
    this.by.delete(`${agentId}|${key}`);
  }

  private behind(agentId: string, key: string): LeftBehind[] {
    return this.by.get(`${agentId}|${key}`) ?? [];
  }

  private keep(agentId: string, key: string, sessionId: string, process: CliProcess | null): LeftBehind {
    const all = this.behind(agentId, key);
    const known = all.find((one) => one.sessionId === sessionId);
    const one = Object.assign(known ?? { sessionId, said: null }, { process, told: false });
    if (!known) this.by.set(`${agentId}|${key}`, [...all, one]);
    return one;
  }

  /** What was said in a session that no turn has read, taken to be told. */
  private take(agentId: string, one: LeftBehind): void {
    const updates = this.words.take(ownKey(agentId, one.sessionId));
    if (updates.length > 0) heard(one, readUnseen(updates));
  }

  /** What a session left behind says now, until its CLI has said all of it: held, so that no other turn stops it meanwhile. */
  private async whole(one: LeftBehind, cli: CliConnection, signal: AbortSignal | undefined): Promise<void> {
    if (!this.words.unread(ownKey(cli.agentId, one.sessionId))) return;
    const read = readUnseen();
    const release = cli.hold();
    try {
      await this.words.follow(ownKey(cli.agentId, one.sessionId), read, { ...(signal ? { signal } : {}), gone: () => cli.closed !== null });
    } finally {
      release();
    }
    heard(one, read);
  }

  /** The prompt that told of them was answered: one with nothing more to come is closed where it is still open. */
  private answered(agentId: string, key: string): void {
    const kept = this.behind(agentId, key).filter((one) => {
      const over = one.process === null || (one.said !== null && !this.open(one.process, one.sessionId));
      if (over) this.letGo(agentId, key, one);
      one.said = null;
      one.told = true;
      return !over;
    });
    if (kept.length > 0) this.by.set(`${agentId}|${key}`, kept);
    else this.by.delete(`${agentId}|${key}`);
  }

  /** Whether a conversation goes on in the very session it left, with a CLI that copies none: what is said there is of both. */
  private isIn(agentId: string, key: string, { sessionId }: LeftBehind): boolean {
    return this.processes.holding(agentId, key)?.cli.sessionOf(key) === sessionId;
  }

  private letGo(agentId: string, key: string, one: LeftBehind): void {
    if (!this.isIn(agentId, key, one)) this.words.forget(ownKey(agentId, one.sessionId));
    one.process?.cli.end(one.sessionId);
  }
}

/** What was read of a session's, kept to be told: no words of it too, since it went on, which it does once something ended. */
function heard(one: LeftBehind, read: UpdateReader): void {
  read.end();
  one.said = [one.said, read.text].filter(Boolean).join("\n\n");
}
