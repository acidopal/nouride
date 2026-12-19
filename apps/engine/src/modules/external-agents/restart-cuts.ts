/**
 * The sessions a restart stopped at work, and what each is told of it at its next prompt.
 *
 * A daemon that stops asks each CLI to end its prompt (`runner.ts`, on the turn's signal). The CLI ends the step it
 * was running in its own words, and its own words are a person's: Claude Code records "The user doesn't want to
 * proceed with this tool use", and tells itself to stop and wait for the person. The agent whose command an update
 * cut off read that as the person's no, and left the work. A stop sent to every process of the service at once ends the
 * CLI's prompt before the daemon asks: the same cut, read from how the prompt ended while the daemon was stopping. A
 * CLI stopped that way ends its own command first and closes it as failed, so the step is one that failed just then.
 *
 * Nouride cannot change what a CLI writes into its own session. So the session is told what happened, in Nouride's
 * words, in the next prompt it is given, whoever starts that turn: the turn taken up after the restart, or the
 * person's next message. Written down as the stop happens and kept in the database, since the process that stopped
 * the session is not the one that prompts it next.
 */

import { clip, oneLine } from "@nouride/shared";

/** Where the stopped sessions are written: by session key, the steps each was cut off in as one line (none: empty). */
export interface RestartCutsFile {
  load(): Record<string, string>;
  save(cuts: Record<string, string>): void;
}

/** The steps named to the session at most, and one step's line at most: a command, not its output. */
const STEPS_NAMED = 3;
const STEP_CHARS = 200;

/** A step its CLI closed as failed this close to a prompt the daemon's stop ended was cut off by that stop. */
const FAILED_WITH_THE_STOP_MS = 2_000;

/** The agent's own steps at work in one turn, by call: what a restart that stops the turn cuts off. */
export class StepsAtWork {
  private readonly running = new Map<string, string>();
  private readonly failed: { step: string; at: number }[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  began(callId: string, step: string): void {
    this.running.set(callId, step);
  }

  ended(callId: string, failed: boolean): void {
    const step = this.running.get(callId);
    if (step !== undefined && failed) this.failed.push({ step, at: this.now() });
    this.running.delete(callId);
  }

  /** Those running now: what a stop of the turn cuts off, read before its CLI is asked to end its prompt. */
  open(): string[] {
    return [...this.running.values()];
  }

  /** With those its CLI closed as failed a moment ago: what a stop of the CLI itself cut off, read as its prompt ends. */
  cutWithItsCli(): string[] {
    const since = this.now() - FAILED_WITH_THE_STOP_MS;
    return [...this.failed.filter((one) => one.at >= since).map((one) => one.step), ...this.running.values()];
  }
}

export class RestartCuts {
  private by: Record<string, string>;

  /** Without a file, held for the process alone: a test's service. */
  constructor(private readonly file?: RestartCutsFile) {
    this.by = file?.load() ?? {};
  }

  /** A restart stopped the session's prompt, with these steps of the agent's own still running. */
  mark(agentId: string, key: string, steps: readonly string[]): void {
    const named = steps.slice(0, STEPS_NAMED).map((step) => `\`${clip(oneLine(step), STEP_CHARS)}\``);
    const more = steps.length - named.length;
    this.keep({ ...this.by, [`${agentId}|${key}`]: named.join(", ") + (more > 0 ? ` and ${more} more` : "") });
  }

  /** The steps the session was cut off in, as it is told them; undefined where no restart stopped it. */
  of(agentId: string, key: string): string | undefined {
    return this.by[`${agentId}|${key}`];
  }

  /** The session was told, or its conversation ended: nothing is owed it. */
  told(agentId: string, key: string): void {
    if (!(`${agentId}|${key}` in this.by)) return;
    this.keep(Object.fromEntries(Object.entries(this.by).filter(([at]) => at !== `${agentId}|${key}`)));
  }

  private keep(cuts: Record<string, string>): void {
    this.by = cuts;
    this.file?.save(cuts);
  }
}

/**
 * What the session's next prompt opens with. `held`: it is the session that was stopped, reopened, so its own record
 * of how the step ended is in front of it, and is named as not the person's.
 */
export function restartCutNote(steps: string, held: boolean): string {
  const what = steps ? `The step running then (${steps}) was cut off by the restart` : "What you were doing then was cut off by the restart";
  return (
    `[Nouride: the daemon restarted while you were working here, and stopped you with it. ${what}: nobody refused it and the person did not stop you` +
    `${held ? ", whatever this session says of how it ended" : ""}. It did not finish, and may have partly run: check what it left before you run it again.]\n\n`
  );
}
