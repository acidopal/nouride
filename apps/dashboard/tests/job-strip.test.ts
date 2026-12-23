/**
 * Background work while it runs (`JobStrip`): the list starts folded, and its line opens it and folds it again, as a
 * finished job's steps fold. Several long commands took the conversation's screen for as long as they ran, and a script
 * written inline filled it for the seconds it ran, then went. Opened, a command is one line with its middle cut out.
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
/** Where a row's links lead. */
const hrefs = (row: HTMLElement) => [...row.querySelectorAll("a")].map((link) => link.getAttribute("href"));

describe("background jobs, while they run", () => {
  test("folded at first; their line opens them and folds them away again", async () => {
    answer({ "/sessions/ses_1/live": { status: 200, body: { turn: LIVE.turn, jobs } } });
    const seen: { expanded: string | null; commands: number }[] = [];
    let words = "";
    await renderPage("/chat/ses_1", async (host) => {
      const line = () => host.querySelector<HTMLButtonElement>("[data-waiting-strip] > button");
      const look = () => seen.push({ expanded: line()!.getAttribute("aria-expanded"), commands: [...host.querySelectorAll("[data-waiting]")].filter((row) => /bun run build|read the four logs/.test(row.textContent ?? "")).length });
      await eventually(() => line() !== null, 3_000, "the jobs' line");
      look();
      line()!.click();
      await eventually(() => line()!.getAttribute("aria-expanded") === "true", 2_000, "the list opened");
      look();
      line()!.click();
      await eventually(() => line()!.getAttribute("aria-expanded") === "false", 2_000, "the list folded away again");
      look();
      // A helper is an answer waited for; a command is background work.
      words = line()!.textContent ?? "";
    });
    expect(words).toBe("Waiting for 1 answer, 1 background job running");
    expect(seen).toEqual([
      { expanded: "false", commands: 0 },
      { expanded: "true", commands: 2 },
      { expanded: "false", commands: 0 },
    ]);
  });

  test("a script written inline is one line once opened: its start and its end, the middle cut out", async () => {
    const body = Array.from({ length: 120 }, (_, n) => `rows.append(make_row(${n}))`).join("\n");
    const script = `bash -lc mkdir -p out && cat > out/make.py <<'EOF'\nimport csv\n${body}\nEOF\ncd out && python3 make.py > run.log 2>&1; echo "exit=$?"`;
    const long = [{ id: "job_long", kind: "command", command: script, startedAt: Date.now() - 2_000 }] as RunningJob[];
    answer({ "/sessions/ses_1/live": { status: 200, body: { turn: LIVE.turn, jobs: long } } });
    let said = "";
    await renderPage("/chat/ses_1", async (host) => {
      const line = () => host.querySelector<HTMLButtonElement>("[data-waiting-strip] > button");
      await eventually(() => line() !== null, 3_000, "the jobs' line");
      line()!.click();
      const row = () => host.querySelector<HTMLElement>('[data-waiting="job_long"] a > span.font-mono');
      await eventually(() => row() !== null, 2_000, "the command's row");
      said = row()!.textContent ?? "";
    });
    expect(script.length).toBeGreaterThan(3_000);
    expect(said.length).toBeLessThanOrEqual(120);
    expect(said).toStartWith("bash -lc mkdir -p out && cat > out/make.py <<'EOF' import csv");
    expect(said).toEndWith('make.py > run.log 2>&1; echo "exit=$?"');
    expect(said).toContain("…");
    expect(said).not.toContain("make_row(60)");
    expect(said).not.toContain("\n");
  });
});

describe("a helper a coding CLI started itself, at work in its background", () => {
  test("a helper's row: an answer waited for, named for its CLI, at work, what it was started for in plain words, its page a press away and no stop", async () => {
    const own = [{ id: "cli:coder:helper:a5b3", kind: "helper", command: "helper: Read the four logs", task: "Read the four logs", state: "working", startedAt: Date.now() - 125_000, agentId: "coder", cli: "Claude Code", stoppable: false }] as RunningJob[];
    answer({ "/sessions/ses_1/live": { status: 200, body: { turn: LIVE.turn, jobs: own } } });
    let seen: { words: string; text: string; mono: number; links: (string | null)[]; stops: number; state: string | undefined } | null = null;
    await renderPage("/chat/ses_1", async (host) => {
      const row = () => host.querySelector<HTMLElement>('[data-waiting="cli:coder:helper:a5b3"]');
      const line = () => host.querySelector<HTMLButtonElement>("[data-waiting-strip] > button");
      await eventually(() => line() !== null, 3_000, "the jobs' line");
      const words = line()!.textContent ?? "";
      line()!.click();
      await eventually(() => row() !== null, 3_000, "the CLI's helper's row");
      seen = { words, text: row()!.textContent ?? "", mono: row()!.querySelectorAll("span.font-mono.break-all").length, links: hrefs(row()!), stops: row()!.querySelectorAll("button").length, state: row()!.dataset.state };
    });
    expect(seen!.words).toBe("Waiting for 1 answer");
    // Not "left running", a command's words: it is at work, and its line is no command.
    expect(seen!.text).toMatch(/^Claude Code's helperworkingRead the four logs2m/);
    expect(seen!.mono).toBe(0);
    expect(seen!.links).toEqual(["/dashboard/jobs/cli%3Acoder%3Ahelper%3Aa5b3"]);
    expect(seen!.stops).toBe(0);
    expect(seen!.state).toBe("working");
  });
});

describe("a command a coding CLI left running", () => {
  test("the CLI's own: said by the CLI's name, its line whole, its page a press away and no stop", async () => {
    const left = [{ id: "cli:coder:11", kind: "command", command: "whisper talk.mp3 --model small", startedAt: Date.now() - 240_000, agentId: "coder", cli: "Claude Code", stoppable: false }] as RunningJob[];
    answer({ "/sessions/ses_1/live": { status: 200, body: { turn: LIVE.turn, jobs: left } } });
    let seen: { text: string; links: (string | null)[]; stops: number } | null = null;
    await renderPage("/chat/ses_1", async (host) => {
      const row = () => host.querySelector<HTMLElement>('[data-waiting="cli:coder:11"]');
      const line = () => host.querySelector<HTMLButtonElement>("[data-waiting-strip] > button");
      await eventually(() => line() !== null, 3_000, "the jobs' line");
      line()!.click();
      await eventually(() => row() !== null, 3_000, "the CLI's command's row");
      seen = { text: row()!.textContent ?? "", links: hrefs(row()!), stops: row()!.querySelectorAll("button").length };
    });
    expect(seen!.text).toMatch(/^Claude Codeleft runningwhisper talk\.mp3 --model small4m/);
    expect(seen!.links).toEqual(["/dashboard/jobs/cli%3Acoder%3A11"]);
    expect(seen!.stops).toBe(0);
  });
});
