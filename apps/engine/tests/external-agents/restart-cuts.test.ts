/**
 * A command a restart cut off reaches the agent as a restart, not as the person's no.
 *
 * A daemon that stops asks each coding CLI to end its prompt. The CLI closes the step it was running in its own words,
 * and Claude Code's are a person's: "The user doesn't want to proceed with this tool use". An agent cutting a video
 * when an update restarted the daemon read that as its person's refusal, and left the work. Nouride cannot change
 * what a CLI writes into its own session, so the session is told what happened at its next prompt: written down as
 * the stop happens, kept across the restart, said once.
 *
 * The store and the note by themselves; then the stop, the restart and the next prompt against the fake CLI, started
 * as a real process, which ends a cancelled command as Claude Code does.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliRow } from "@nouride/acp";
import type { LoadedAgent } from "@nouride/shared";
import { privateWorkspace } from "@nouride/persona";
import { cliRestartCutsState, externalInstructionsState, externalSessionsState } from "@/commons/daemon-state.ts";
import type { StateRows } from "@/commons/daemon-state.store.ts";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { restartCutNote, RestartCuts, StepsAtWork } from "@/modules/external-agents/restart-cuts.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { RESTARTING, STOPPED_BY_PERSON } from "@/modules/pipeline/active-turns.ts";
import { stateRows } from "../helpers.ts";
import { eventually } from "../wait.ts";

const KEY = "telegram:coder|555";
const NOBODY = "nobody refused it and the person did not stop you";

describe("the sessions a restart stopped, and what each is told", () => {
  test("kept by session with the steps it was cut off in, read by the next process, and gone once told", () => {
    const rows = stateRows();
    const cuts = new RestartCuts(cliRestartCutsState(rows));
    expect(cuts.of("coder", KEY)).toBeUndefined();
    cuts.mark("coder", KEY, ["ffmpeg -i talk.mp4 cut.mp4"]);
    cuts.mark("nox", KEY, []);
    // The process that stopped the session is not the one that prompts it next.
    const next = new RestartCuts(cliRestartCutsState(rows));
    expect(next.of("coder", KEY)).toBe("`ffmpeg -i talk.mp4 cut.mp4`");
    expect(next.of("nox", KEY)).toBe("");
    expect(next.of("coder", "telegram:coder|556")).toBeUndefined();
    next.told("coder", KEY);
    expect(new RestartCuts(cliRestartCutsState(rows)).of("coder", KEY)).toBeUndefined();
    expect(new RestartCuts(cliRestartCutsState(rows)).of("nox", KEY)).toBe("");
  });

  test("three steps are named and the rest counted, each on one line and cut where it is long", () => {
    const cuts = new RestartCuts();
    cuts.mark("coder", KEY, ["one", "two\nlines", "three", "four", "five"]);
    expect(cuts.of("coder", KEY)).toBe("`one`, `two lines`, `three` and 2 more");
    cuts.mark("coder", KEY, [`curl ${"x".repeat(500)}`]);
    expect(cuts.of("coder", KEY)!.length).toBeLessThan(210);
  });

  test("a turn's steps at work: those running, and with them one its CLI closed as failed a moment before", () => {
    let now = 1_000;
    const steps = new StepsAtWork(() => now);
    steps.began("c1", "bun test");
    steps.ended("c1", true);
    steps.began("c2", "git status");
    steps.ended("c2", false);
    steps.began("c3", "ffmpeg -i talk.mp4 cut.mp4");
    now += 60_000;
    // The test that failed a minute ago was not cut off by anything; the command running is.
    expect(steps.open()).toEqual(["ffmpeg -i talk.mp4 cut.mp4"]);
    expect(steps.cutWithItsCli()).toEqual(["ffmpeg -i talk.mp4 cut.mp4"]);
    // Its CLI, stopped itself, ends the command and closes it as failed: nothing runs, and that step is the one cut off.
    steps.ended("c3", true);
    expect(steps.open()).toEqual([]);
    expect(steps.cutWithItsCli()).toEqual(["ffmpeg -i talk.mp4 cut.mp4"]);
    now += 2_001;
    expect(steps.cutWithItsCli()).toEqual([]);
  });

  test("the note says the restart, the step, that nobody refused it, and to check before running it again", () => {
    expect(restartCutNote("`ffmpeg -i talk.mp4 cut.mp4`", true)).toBe(
      "[Nouride: the daemon restarted while you were working here, and stopped you with it. The step running then (`ffmpeg -i talk.mp4 cut.mp4`) was cut off by the restart: " +
        `${NOBODY}, whatever this session says of how it ended. It did not finish, and may have partly run: check what it left before you run it again.]\n\n`,
    );
    // A session that began new holds no record of how the step ended to be set right; one stopped between steps names none.
    expect(restartCutNote("", false)).toBe(`[Nouride: the daemon restarted while you were working here, and stopped you with it. What you were doing then was cut off by the restart: ${NOBODY}. It did not finish, and may have partly run: check what it left before you run it again.]\n\n`);
  });
});

const FAKE = join(import.meta.dir, "fixtures/fake-cli.ts");
const services: ExternalAgents[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.stopAll();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const row = (env: Record<string, string>): CliRow => ({
  id: "fake",
  name: "Fake CLI",
  command: process.execPath,
  args: [FAKE],
  install: "it is a test",
  versionArgs: ["--version"],
  profileEnv: "FAKE_HOME",
  env,
  modes: { folder: "yolo", risky: "default", all: "default" },
  instructionFile: "AGENTS.md",
});

/** A CLI at a command until its prompt is cancelled, and one that says its prompt back. */
const AT_A_COMMAND = { FAKE_MODE: "command" };
const ECHO = { FAKE_MODE: "script", FAKE_SCRIPT: JSON.stringify([{ echo: true }]) };

function workspace(): { dir: string; rows: StateRows } {
  const dir = mkdtempSync(join(tmpdir(), "external-cuts-"));
  dirs.push(dir);
  mkdirSync(privateWorkspace(dir, "coder"), { recursive: true });
  return { dir, rows: stateRows() };
}

/** The service as boot makes it, its state in the database: a second one over the same rows is the daemon after a restart. */
function start(at: { dir: string; rows: StateRows }, env: Record<string, string>) {
  const service = new ExternalAgents({ rows: () => [row(env)], workspaceDir: () => at.dir, secretsFor: () => ({}), sessions: externalSessionsState(at.rows), instructions: externalInstructionsState(at.rows), restartCuts: cliRestartCutsState(at.rows) });
  services.push(service);
  return service;
}

const agent = (dir: string) => ({ config: { id: "coder", displayName: "Coder", external: { cli: "fake" } }, persona: { identity: "# IDENTITY\nCoder", soul: "Be brief." }, dir }) as unknown as LoadedAgent;

/** A turn in chat 555; `steps` what it did, as the turn's record keeps them. */
function turn(service: ExternalAgents, dir: string, text: string, over: Record<string, unknown> = {}) {
  const steps: string[] = [];
  const req = { agent: agent(dir), toolset: { definitions: [], get: () => undefined }, history: [], userMessage: { role: "user", content: text }, gateway: "telegram", gatewayId: "telegram:coder", chatId: "555", senderId: "555", senderName: "Mira", ...over } as unknown as TurnRequest;
  const deps = { onActivity: (kind: string, said: string) => void steps.push(`${kind}:${said.replace(/ · \d+ms$/, "")}`) } as unknown as ExecutorDeps;
  return { steps, running: service.runnerFor(agent(dir), deps)!.run(req) };
}

const kept = (rows: StateRows) => JSON.parse(rows.get("cli-restart-cuts") ?? "{}") as Record<string, string>;

/** A turn at a command, stopped with `reason` as the turn's signal carries it; the daemon then stopped. */
async function stoppedAtACommand(at: { dir: string; rows: StateRows }, reason: string): Promise<string[]> {
  const before = start(at, AT_A_COMMAND);
  const controller = new AbortController();
  const { steps, running } = turn(before, at.dir, "cut the talk", { signal: controller.signal });
  await eventually(() => steps.includes("tool:ffmpeg -i talk.mp4 cut.mp4"), 10_000, "the command running");
  controller.abort(reason);
  expect((await running).stopReason).toBe("stop");
  await before.stopAll();
  return steps;
}

describe("a restart while a coding CLI runs a command", () => {
  test("the CLI ends the command as refused by a person; after the restart its session is told it was the restart, which command, and that nobody refused it; once", async () => {
    const at = workspace();
    // What a shutdown gives the turns it could not wait for (`boot/interrupted.ts`).
    const steps = await stoppedAtACommand(at, RESTARTING);
    // The fault's cause, as the CLI wrote it and as it stays in its session.
    expect(steps).toContain("tool_done:Bash failed: The user doesn't want to proceed with this tool use.");
    expect(kept(at.rows)).toEqual({ [`coder|${KEY}`]: "`ffmpeg -i talk.mp4 cut.mp4`" });

    const after = start(at, ECHO);
    const resumed = turn(after, at.dir, "[system] The daemon restarted while you were working, and it is back. Carry on from where you stopped.");
    const prompt = (await resumed.running).text;
    // The session that was stopped, reopened: its own record of the step is set right before anything else is said.
    expect((await after.connection(agent(at.dir))).stderrTail).toContain("loaded:s1");
    expect(prompt).toStartWith(restartCutNote("`ffmpeg -i talk.mp4 cut.mp4`", true));
    expect(prompt).toContain(`was cut off by the restart: ${NOBODY}, whatever this session says of how it ended.`);
    expect(prompt).toContain("Carry on from where you stopped.");
    // Told and answered: nothing is owed it.
    expect(kept(at.rows)).toEqual({});
    expect((await turn(after, at.dir, "and then?").running).text).not.toContain("the daemon restarted");
  });

  test("the person's next message, with no turn taken up for them, is told the same", async () => {
    const at = workspace();
    await stoppedAtACommand(at, RESTARTING);
    const after = start(at, ECHO);
    const prompt = (await turn(after, at.dir, "why did you stop?").running).text;
    expect(prompt).toStartWith("[Nouride: the daemon restarted while you were working here, and stopped you with it. The step running then (`ffmpeg -i talk.mp4 cut.mp4`) was cut off by the restart");
    expect(prompt).toContain("] Mira: why did you stop?");
  });

  test("a session that cannot be reopened is told too, without a word on what its session says", async () => {
    const at = workspace();
    await stoppedAtACommand(at, RESTARTING);
    const after = start(at, { ...ECHO, FAKE_LOAD: "gone" });
    const prompt = (await turn(after, at.dir, "go on").running).text;
    expect(prompt).toStartWith(restartCutNote("`ffmpeg -i talk.mp4 cut.mp4`", false));
    expect(prompt).not.toContain("whatever this session says");
    expect(kept(at.rows)).toEqual({});
  });

  test("a stop the person asked for is theirs: nothing is written down, and the session is told nothing", async () => {
    const at = workspace();
    await stoppedAtACommand(at, STOPPED_BY_PERSON);
    expect(kept(at.rows)).toEqual({});
    const after = start(at, ECHO);
    expect((await turn(after, at.dir, "go on").running).text).not.toContain("the daemon restarted");
  });

  test("a stop that reaches the CLI with the daemon ends its prompt before the turn is stopped: written down and told the same", async () => {
    const at = workspace();
    const before = start(at, AT_A_COMMAND);
    let stopping = false;
    // The turn's own signal is never used: the daemon is still waiting for the turn to reach a step's end.
    const { steps, running } = turn(before, at.dir, "cut the talk", { signal: new AbortController().signal, pause: () => stopping, restarting: () => stopping });
    await eventually(() => steps.includes("tool:ffmpeg -i talk.mp4 cut.mp4"), 10_000, "the command running");
    stopping = true;
    process.kill((await before.connection(agent(at.dir))).pid!, "SIGTERM");
    expect((await running).paused).toBe(true);
    expect(kept(at.rows)).toEqual({ [`coder|${KEY}`]: "`ffmpeg -i talk.mp4 cut.mp4`" });
    await before.stopAll();

    const after = start(at, ECHO);
    expect((await turn(after, at.dir, "go on").running).text).toStartWith(restartCutNote("`ffmpeg -i talk.mp4 cut.mp4`", true));
    expect(kept(at.rows)).toEqual({});
  });

  test("a CLI that ends its prompt by itself while the daemon runs on, or under an agent put to sleep, was not stopped by a restart", async () => {
    for (const asleep of [false, true]) {
      const at = workspace();
      const before = start(at, AT_A_COMMAND);
      let paused = false;
      const { steps, running } = turn(before, at.dir, "cut the talk", { pause: () => paused, restarting: () => false });
      await eventually(() => steps.includes("tool:ffmpeg -i talk.mp4 cut.mp4"), 10_000, "the command running");
      paused = asleep;
      process.kill((await before.connection(agent(at.dir))).pid!, "SIGTERM");
      expect((await running).paused === true).toBe(asleep);
      expect(kept(at.rows)).toEqual({});
    }
  });

  test("a prompt that ends as answered while the daemon waits for it was not cut off", async () => {
    const at = workspace();
    const before = start(at, ECHO);
    const result = await turn(before, at.dir, "cut the talk", { restarting: () => true }).running;
    expect(result.text).toContain("cut the talk");
    expect(kept(at.rows)).toEqual({});
  });

  test("the person's stop as the daemon stops is still theirs", async () => {
    const at = workspace();
    const before = start(at, AT_A_COMMAND);
    const controller = new AbortController();
    let stopping = false;
    const { steps, running } = turn(before, at.dir, "cut the talk", { signal: controller.signal, pause: () => stopping, restarting: () => stopping });
    await eventually(() => steps.includes("tool:ffmpeg -i talk.mp4 cut.mp4"), 10_000, "the command running");
    stopping = true;
    controller.abort(STOPPED_BY_PERSON);
    await running;
    expect(kept(at.rows)).toEqual({});
  });

  test("a helper's session ends with its turn: nothing is written down for one", async () => {
    const at = workspace();
    const before = start(at, AT_A_COMMAND);
    const controller = new AbortController();
    const { steps, running } = turn(before, at.dir, "look this up", { signal: controller.signal, cliSession: "helper:1" });
    await eventually(() => steps.includes("tool:ffmpeg -i talk.mp4 cut.mp4"), 10_000, "the command running");
    controller.abort(RESTARTING);
    await running;
    expect(kept(at.rows)).toEqual({});
  });

  test("the conversation ended before its next prompt: `/new` takes what was owed with it", async () => {
    const at = workspace();
    await stoppedAtACommand(at, RESTARTING);
    const after = start(at, ECHO);
    after.forgetSession("coder", "telegram:coder", "555");
    expect(kept(at.rows)).toEqual({});
    expect((await turn(after, at.dir, "something new").running).text).not.toContain("the daemon restarted");
  });
});
