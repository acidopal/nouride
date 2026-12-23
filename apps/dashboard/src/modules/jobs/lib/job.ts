/**
 * What the Helpers page says of a piece of work, decided apart from how it is drawn: how it stands, who handed it to
 * whom, what came of it in a line, which day it goes under and which chat it reports to. Pure, so each answer is tested
 * without a page. What a job is called and what kind it is are said on Work's overview too (`commons/lib/job-words.ts`).
 */

import type { BackgroundJob, BackgroundJobDetail } from "@nouride/wire";
import type { LinkProps } from "@tanstack/react-router";
import { jobTitle, kindOf } from "@/commons/lib/job-words";
import { platformName } from "@/commons/lib/platform";
import { dayOf, daysAgo } from "@/commons/lib/when";

export type JobTab = "all" | "running" | "look";

/**
 * How it stands. `needs`: a person is asked for something, while it runs or after. `unfinished`: it ended before its
 * end (a restart, its clock, a step nobody allowed), which is no error of its own.
 */
export type JobState = "running" | "needs" | "failed" | "unfinished" | "stopped" | "done";

export function stateOf(job: BackgroundJob): JobState {
  if (job.needsYou) return "needs";
  // A row a stopped Nouride left saying "running" is at work no more.
  if (job.status === "running") return job.processAlive === false ? "unfinished" : "running";
  if (job.status === "killed") return "stopped";
  if (job.status === "interrupted") return "unfinished";
  if (job.report && job.report.status !== "success") return job.report.status === "failed" ? "failed" : "unfinished";
  return job.status === "succeeded" ? "done" : "failed";
}

export const STATE_WORDS: Record<JobState, string> = { running: "Running", needs: "Needs you", failed: "Failed", unfinished: "Not finished", stopped: "Stopped", done: "Done" };

/** Whether a tab lists it: Running is each one an agent's card counts, and what to look at is the daemon's to say. */
export function inTab(job: BackgroundJob, tab: JobTab): boolean {
  if (tab === "all") return true;
  return tab === "running" ? job.status === "running" : job.look === true;
}

/** Whose face it is drawn with: the agent doing the work. None for a command, which is a program's. */
export function doerOf(job: BackgroundJob): string | null {
  if (kindOf(job) === "command") return null;
  return job.ask?.agent ?? job.agentId;
}

/** "Nix asked Nouva", in its parts: the names stand out and what is between them does not. */
export interface HandedOver {
  by: string;
  did: string;
  to?: string;
}

export function handedOver(job: BackgroundJob, nameOf: (agentId: string) => string): HandedOver {
  const by = nameOf(job.agentId);
  if (job.ask) return { by, did: "asked", to: nameOf(job.ask.agent) };
  // What its coding app started by itself is said as that app's: Nouride holds no log of it and cannot stop it.
  const inside = job.cli ? ` in ${job.cli}` : "";
  if (kindOf(job) === "helper") return { by, did: `started a helper${inside}` };
  if (job.service) return { by, did: "started a server" };
  return { by, did: `${job.status === "running" ? "is running" : "ran"} a command${inside}` };
}

/** A reason in the daemon's words, which follow a dash, as a sentence of its own. */
export function sentence(words: string): string {
  const said = words.trim();
  if (!said) return "";
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?…]$/.test(said) ? "" : "."}`;
}

const WAITS = "It waits for your answer before it goes on.";
const WORDLESS = "It ended without a word.";
const NOT_ALLOWED = "Something it asked to do was not allowed, so that part was not done.";
const KEPT = "What it had written so far is kept.";

/** Why it did not get to its end, in a sentence. Empty where nothing says so. */
function whyNot(job: BackgroundJob): string {
  if (job.status === "running") return job.processAlive === false ? "Nouride stopped while it ran, and it stopped with it." : "";
  if (job.status === "interrupted") return job.startedAgain ? "Nouride restarted while it ran, which cut it off. It was started again." : "Nouride restarted while it ran, which cut it off.";
  if (!job.report || job.report.status === "success") return "";
  return job.report.status === "requires_human" ? NOT_ALLOWED : sentence(job.report.reason ?? "");
}

/** How a command ended, where its agent said nothing of it. */
function commandEnded(job: BackgroundJob): string {
  if (job.status === "succeeded") return "Finished without an error.";
  return job.exitCode === null ? "It ended with an error." : `Stopped with an error (exit code ${job.exitCode}).`;
}

/** What it says while it runs, where nothing it wrote is there to show. */
function atWork(job: BackgroundJob): string {
  if (job.cli) return `${job.cli} started it by itself, and keeps what it writes.`;
  if (job.service) return "It serves until it is stopped.";
  return kindOf(job) === "command" ? "Nothing printed yet." : "Working on it.";
}

const stoppedBy = (job: BackgroundJob): string => (job.stoppedBy ? `Stopped by ${job.stoppedBy}` : "Stopped");

/** Its line in the list: what came of it, or what it says so far. */
export function lineOf(job: BackgroundJob): string {
  const state = stateOf(job);
  if (state === "needs" && job.status === "running") return WAITS;
  if (state === "running") return job.soFar || atWork(job);
  if (state === "stopped") return `${stoppedBy(job)}. ${KEPT}`;
  const words = job.report?.summary || job.told || "";
  // What went short of its end says why first: what it had written opens on what it did, which reads as an answer.
  if (state === "unfinished" || state === "failed") return [whyNot(job), words].filter(Boolean).join(" ") || commandEnded(job);
  return words || (kindOf(job) === "command" ? commandEnded(job) : WORDLESS);
}

/** What the box with its answer is headed. */
export function answerHeading(job: BackgroundJob): string {
  switch (stateOf(job)) {
    case "running":
      return "So far";
    case "needs":
      return job.status === "running" ? "Waiting for your answer" : "Half done";
    case "failed":
      return "What went wrong";
    case "unfinished":
      return "How far it got";
    case "stopped":
      return stoppedBy(job);
    default:
      return "What came of it";
  }
}

/** What the box with its answer holds, each part only where there is one. */
export interface Answer {
  /** The page's own sentence, before anything that was written: why it did not get to its end, or that nothing was said. */
  says?: string;
  /** What its agent, or the one asked, wrote: Markdown. */
  wrote?: string;
  /** The last lines a command printed. */
  printed?: string;
}

/** What came of it, or how far it is: from its row alone until its page's own answer is in (`whole`). */
export function answerOf(job: BackgroundJob, whole: Pick<BackgroundJobDetail, "told" | "printed"> = {}): Answer {
  const state = stateOf(job);
  const command = kindOf(job) === "command";
  const printed = whole.printed ? { printed: whole.printed } : {};
  if (state === "needs" && job.status === "running") return { says: WAITS };
  if (state === "running") {
    if (command) return whole.printed ? printed : { says: atWork(job) };
    return job.soFar ? { wrote: job.soFar } : { says: atWork(job) };
  }
  const wrote = job.report?.conclusion || job.report?.summary || whole.told || job.told || (command ? "" : job.soFar) || "";
  const words = wrote ? { wrote } : {};
  if (state === "stopped") return { says: KEPT, ...words, ...printed };
  if (state === "needs") return words;
  if (state === "done") return wrote ? words : { says: command ? commandEnded(job) : WORDLESS, ...printed };
  const why = whyNot(job) || (wrote ? "" : command ? commandEnded(job) : WORDLESS);
  return { ...(why ? { says: why } : {}), ...words, ...printed };
}

/** What it was given, as the page heads it, and each part of it: a helper's brief has up to four, each said in its own words. */
export function givenOf(job: BackgroundJob, nameOf: (agentId: string) => string): { heading: string; parts: { label?: string; text: string }[]; code: boolean } {
  const parts = (...all: { label?: string; text: string | undefined }[]) => all.flatMap(({ label, text }) => (text?.trim() ? [{ ...(label ? { label } : {}), text }] : []));
  if (job.ask) return { heading: `What ${nameOf(job.agentId)} asked`, parts: parts({ text: job.ask.task }), code: false };
  if (kindOf(job) === "command") return { heading: "What it ran", parts: parts({ text: job.command }), code: true };
  const brief = job.brief ?? { goal: job.command.replace(/^helper: /, "") };
  return {
    heading: "What it was given",
    parts: parts({ text: brief.goal }, { label: "What it was told", text: brief.context }, { label: "What to keep to", text: brief.constraints }, { label: "What to hand back", text: brief.deliverable }),
    code: false,
  };
}

/** What the search looks in: what a row shows, what it was given, and its id. */
export function searchedIn(job: BackgroundJob, nameOf: (agentId: string) => string): string[] {
  const { by, did, to = "" } = handedOver(job, nameOf);
  return [jobTitle(job), by, did, to, lineOf(job), job.command, job.brief?.goal ?? "", job.ask?.task ?? "", job.id];
}

/** When it is placed in the list: when it ended, and while it runs when it began. */
export const placedAt = (job: BackgroundJob): number => job.endedAt ?? job.startedAt;

export interface JobDay<T> {
  heading: string;
  rows: T[];
}

/** The day a list puts one under. */
function dayHeading(at: number, now: number): string {
  const days = daysAgo(at, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return days < 7 ? new Date(at).toLocaleDateString([], { weekday: "long" }) : dayOf(at, now);
}

/** The list in its parts: what is at work, then each day, the newest first, by when it ended. */
export function byDay<T>(rows: readonly T[], jobOf: (row: T) => BackgroundJob, now: number): JobDay<T>[] {
  const newest = (a: T, b: T) => placedAt(jobOf(b)) - placedAt(jobOf(a));
  const days: JobDay<T>[] = [];
  const running = rows.filter((row) => jobOf(row).status === "running").sort(newest);
  if (running.length > 0) days.push({ heading: "Now", rows: running });
  for (const row of rows.filter((one) => jobOf(one).status !== "running").sort(newest)) {
    const heading = dayHeading(placedAt(jobOf(row)), now);
    const last = days.at(-1);
    if (last && last.heading === heading) last.rows.push(row);
    else days.push({ heading, rows: [row] });
  }
  return days;
}

/** A mission's turns, and what they leave running, report on this connection: the chat id is the mission's. */
const MISSION_GATEWAY = "web:mission";
/** An automation's own run is no person's chat: `cron:` and the automation's id. */
const AUTOMATION_CHAT = "cron:";

/** What it reports to: where it opens, what the button there says, and its name. Null where it reports to no chat. */
export function reportsTo(job: BackgroundJob, nameOf: (agentId: string) => string, chatNamed: string | undefined): { link: LinkProps; open: string; words: string } | null {
  if (!job.gatewayId || !job.chatId) return null;
  if (job.gatewayId === MISSION_GATEWAY) return { link: { to: "/missions/$missionId", params: { missionId: job.chatId } }, open: "Open the mission", words: "A mission" };
  if (job.chatId.startsWith(AUTOMATION_CHAT)) return { link: { to: "/automations/$id", params: { id: job.chatId.slice(AUTOMATION_CHAT.length) } }, open: "Open the automation", words: "An automation" };
  return {
    link: { to: "/chat/$sessionId", params: { sessionId: `ses_${job.agentId}:${job.gatewayId}:${job.chatId}` } },
    open: "Open the chat",
    words: `${platformName(job.gatewayId)}, ${chatNamed ?? `${nameOf(job.agentId)}'s chat`}`,
  };
}

/** The opening of a message to the agent that waits on a person, for its box: which work it is about, and then theirs to write. */
export const answerDraft = (job: BackgroundJob): string => `About "${jobTitle(job)}": `;

/** The page's own address: the tab and the agent it is narrowed to. */
export interface JobsSearch {
  tab?: "running" | "look";
  agent?: string;
}

export function parseJobsSearch(search: Record<string, unknown>): JobsSearch {
  return {
    ...(search.tab === "running" || search.tab === "look" ? { tab: search.tab } : {}),
    ...(typeof search.agent === "string" && search.agent ? { agent: search.agent } : {}),
  };
}
