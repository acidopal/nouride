/**
 * The helpers a coding CLI starts itself and leaves at work in its background, as its connector says them
 * (`CliRow.background`): Claude Code's `Agent` call with `run_in_background`. One goes on inside the CLI's own process
 * after the prompt that started it has ended: it is no command under the CLI, no step of a turn is open for it, and
 * the chat said nothing of it. A restart that found the CLI quiet stopped it, and the helper with it.
 *
 * Kept by connection, so a CLI that is gone holds none. Each counts as a command the CLI left running does
 * (`LeftRunning.commandsOf`): its CLI is not stopped while one runs, a restart that was asked for waits for it, a stop
 * that does not wait has its chat told at the next start. And the chat its session answers has a row for it
 * (`helpersIn`, with the commands left running there: `LeftRunning.leftIn`), as Helpers does for every session's
 * (`helpersOf`, `LeftRunning.leftNow`).
 */

import type { SaidHelpers } from "@nouride/acp";
import type { CommandLeft } from "./left-running.ts";
import { ownKey, type OwnChat } from "./own-words.ts";

/** A helper at work now: the connector's id for it, what it was started for, and when it was first said to run. */
interface OwnHelper {
  id: string;
  title: string;
  startedAt: number;
}

export class OwnHelpers {
  private readonly bySession = new Map<string, OwnHelper[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /** What the connector said: all of a session's helpers at work now. One it said before keeps its start. */
  said(said: SaidHelpers | null): void {
    if (!said) return;
    const before = new Map((this.bySession.get(said.sessionId) ?? []).map((helper) => [helper.id, helper]));
    if (said.helpers.length === 0) this.bySession.delete(said.sessionId);
    else this.bySession.set(said.sessionId, said.helpers.map((helper) => before.get(helper.id) ?? { ...helper, startedAt: this.now() }));
  }

  /** A session let go: its helpers end with it. */
  forget(sessionId: string): void {
    this.bySession.delete(sessionId);
  }

  /** How many are at work, in every session of the CLI's. */
  get running(): number {
    return [...this.bySession.values()].reduce((sum, helpers) => sum + helpers.length, 0);
  }

  /** Each session with helpers at work, and those. */
  sessions(): [string, readonly OwnHelper[]][] {
    return [...this.bySession];
  }
}

/** A running CLI as read here: whether its process lives, its name for people, and its helpers where it keeps any. */
export interface HoldsHelpers {
  pid: number | undefined;
  row: { name: string };
  helpers?: Pick<OwnHelpers, "sessions">;
}

/** The helpers at work in one CLI's sessions, each a row with the conversation `placeOf` gives its session, where it gives one. */
export function helpersOf(agentId: string, connection: HoldsHelpers, placeOf: (key: string) => OwnChat | undefined): CommandLeft[] {
  return (connection.helpers?.sessions() ?? []).flatMap(([sessionId, helpers]) => {
    const place = placeOf(ownKey(agentId, sessionId));
    return helpers.map((helper) => ({ group: 0, line: helper.title, startedAt: helper.startedAt, agentId, cli: connection.row.name, helper: helper.id, ...(place ? { place } : {}) }));
  });
}

/**
 * The helpers at work in the sessions that answer a chat, each a row for it: `chatOf` gives the chat a session answers
 * (`OwnWords.chatOf`), none for one that answers another agent's ask or a mission.
 */
export function helpersIn(running: ReadonlyMap<string, HoldsHelpers>, chatOf: (key: string) => OwnChat | undefined, gatewayId: string, chatId: string): CommandLeft[] {
  return [...running].flatMap(([agentId, connection]) =>
    connection.pid === undefined ? [] : helpersOf(agentId, connection, chatOf).filter((helper) => helper.place?.gatewayId === gatewayId && helper.place.chatId === chatId),
  );
}
