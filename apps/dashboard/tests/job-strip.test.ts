/**
 * Background work while it runs (`JobStrip`): its line folds the list away and opens it again, as a finished job's steps
 * fold. Several long commands took the conversation's screen for as long as they ran, with no way to put them aside.
 * Through the app, on a conversation whose live read hands the rows: a row opens its job's page, which needs the router.
 */

import { describe, expect, test } from "bun:test";
import type { RunningJob } from "@nouride/wire";
import { answer, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const LIVE = WIRE["/sessions/ses_1/live"] as { turn: Record<string, unknown> };
const jobs = [
  { id: "job_1", kind: "exec", command: "bun run build", startedAt: Date.now() - 65_000 },
  { id: "job_2", kind: "helper", command: "read the four logs", startedAt: Date.now() - 5_000 },
] as unknown as RunningJob[];

describe("background jobs, while they run", () => {
  test("open at first; their line folds them away and opens them again", async () => {
    answer({ "/sessions/ses_1/live": { status: 200, body: { turn: LIVE.turn, jobs } } });
    const seen: { expanded: string | null; commands: number }[] = [];
    let words = "";
    await renderPage("/chat/ses_1", async (host) => {
      const line = () => host.querySelector<HTMLButtonElement>("[data-waiting-strip] > button");
      const look = () => seen.push({ expanded: line()!.getAttribute("aria-expanded"), commands: [...host.querySelectorAll("[data-waiting]")].filter((row) => /bun run build|read the four logs/.test(row.textContent ?? "")).length });
      await eventually(() => line() !== null, 3_000, "the jobs' line");
      look();
      line()!.click();
      await eventually(() => line()!.getAttribute("aria-expanded") === "false", 2_000, "the list folded away");
      look();
      line()!.click();
      await eventually(() => line()!.getAttribute("aria-expanded") === "true", 2_000, "the list opened again");
      look();
      // A helper is an answer waited for; a command is background work.
      words = line()!.textContent ?? "";
    });
    expect(words).toBe("Waiting for 1 answer, 1 background job running");
    expect(seen).toEqual([
      { expanded: "true", commands: 2 },
      { expanded: "false", commands: 0 },
      { expanded: "true", commands: 2 },
    ]);
  });
});

describe("a command a coding CLI left running", () => {
  test("the CLI's own: said by the CLI's name, its line whole, no page to open and no stop", async () => {
    const left = [{ id: "cli:coder:11", kind: "command", command: "whisper talk.mp3 --model small", startedAt: Date.now() - 240_000, agentId: "coder", cli: "Claude Code", stoppable: false }] as RunningJob[];
    answer({ "/sessions/ses_1/live": { status: 200, body: { turn: LIVE.turn, jobs: left } } });
    let seen: { text: string; links: number; stops: number } | null = null;
    await renderPage("/chat/ses_1", async (host) => {
      const row = () => host.querySelector<HTMLElement>('[data-waiting="cli:coder:11"]');
      await eventually(() => row() !== null, 3_000, "the CLI's command's row");
      seen = { text: row()!.textContent ?? "", links: row()!.querySelectorAll("a").length, stops: row()!.querySelectorAll("button").length };
    });
    expect(seen!.text).toMatch(/^Claude Codeleft runningwhisper talk\.mp3 --model small4m/);
    expect(seen!.links).toBe(0);
    expect(seen!.stops).toBe(0);
  });
});
