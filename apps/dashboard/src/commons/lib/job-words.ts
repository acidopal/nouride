/**
 * What a background job is, in words, wherever one is drawn: the Helpers page's rows, and the cards of what is helping
 * out on Work's overview. Pure, so each answer is tested without a page.
 */

import type { BackgroundJob } from "@nouride/wire";

export type JobKind = "helper" | "command" | "ask";

export const kindOf = (job: BackgroundJob): JobKind => job.kind ?? "command";

/** What it was asked to do: a helper's goal, an ask's agent and task, a command as it was run. */
export function jobTitle(job: BackgroundJob): string {
  if (job.brief?.goal) return job.brief.goal;
  if (job.ask) return `${job.ask.agent}: ${job.ask.task}`;
  return job.command.replace(/^helper: /, "");
}

/** How long a command's line in a chat's strip may be, the "…" included: two lines of the row at a laptop's width. */
const COMMAND_LINE = 120;

/**
 * A command as a chat's strip says it: one line, its start and its end with the middle cut out, as Telegram's progress
 * line says a step. A script written inline is thousands of characters: drawn whole, it filled the conversation's
 * screen for the seconds the job ran, then went. Its page has it whole.
 */
export function commandLine(command: string, max = COMMAND_LINE): string {
  const line = command.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const keep = max - 1;
  // A third from the end, as the engine's `elide`: what a person wants (the file it runs, where it writes) is there.
  const tail = Math.floor(keep / 3);
  return `${line.slice(0, keep - tail)}…${line.slice(line.length - tail)}`;
}

/** How long it ran, or has run so far. */
export const ranFor = (job: BackgroundJob, now = Date.now()): number => (job.endedAt ?? now) - job.startedAt;

export const anyRunning = (jobs: readonly BackgroundJob[]): boolean => jobs.some((job) => job.status === "running");

/** Running, with a process behind it: a row a stopped Nouride left saying "running" is helping nobody. */
export function runningNow(jobs: readonly BackgroundJob[]): BackgroundJob[] {
  return jobs.filter((job) => job.status === "running" && job.processAlive !== false);
}
