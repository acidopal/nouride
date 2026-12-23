/**
 * A daemon that stops while a coding CLI runs a command writes down that the restart cut it off, through the
 * shutdown's own steps (`stopTurns`) and a pipeline with a real CLI process.
 *
 * Two stops reach a CLI at work. A service's stop tells the daemon alone: the turn is waited for, then stopped with
 * the restart as the reason, and the CLI is asked to end its prompt. A stop sent to every process at once (a service
 * whose unit says so, a terminal's interrupt) ends the CLI's prompt first, with the turn's own stop never coming. A
 * walk in the dev sandbox found the second written down nowhere: its session was told nothing of the restart. And a CLI
 * killed with the daemon, or gone before its last words were read, says nothing of its prompt at all: its turn failed,
 * and the person was told that the CLI had stopped.
 *
 * What the session is then told is `external-agents/restart-cuts.test.ts`.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { CliRow } from "@nouride/acp";
import { privateWorkspace } from "@nouride/persona";
import { stopTurns } from "@/boot/interrupted.ts";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { envelope, FakeGateway } from "../helpers.ts";
import { pipelineBench, type Bench, type Made } from "../pipeline-bench.ts";
import { eventually } from "../wait.ts";

const FAKE = join(import.meta.dir, "../external-agents/fixtures/fake-cli.ts");
const benches: Bench[] = [];
const services: ExternalAgents[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.stopAll();
  for (const bench of benches.splice(0)) bench.dispose();
});

const row = (env: Record<string, string>): CliRow => ({ id: "fake", name: "Fake CLI", command: process.execPath, args: [FAKE], install: "it is a test", versionArgs: ["--version"], profileEnv: "FAKE_HOME", env, modes: { folder: "yolo", risky: "default", all: "default" }, instructionFile: "AGENTS.md" });
const CUT = { "nouva|telegram:main|chat-1": "`ffmpeg -i talk.mp4 cut.mp4`" };

/** What the install keeps of its CLIs' sessions across a restart, and each thing written down of a restart's cuts. */
function kept() {
  let sessions: Record<string, never> = {};
  const cuts: Record<string, string>[] = [];
  return { cuts, sessions: { load: () => sessions, save: (next: Record<string, never>) => void (sessions = next) }, restartCuts: { load: () => cuts.at(-1) ?? {}, save: (next: Record<string, string>) => void cuts.push(next) } };
}

/** The service over what the install keeps, its CLI behaving as `env` says. */
function serviceOver(store: ReturnType<typeof kept>, env: Record<string, string>) {
  let service!: ExternalAgents;
  const deps = (made: Made) => {
    service = new ExternalAgents({ rows: () => [row(env)], workspaceDir: () => made.config.daemon.workspaceDir, secretsFor: () => ({}), sessions: store.sessions as never, restartCuts: store.restartCuts });
    services.push(service);
    mkdirSync(privateWorkspace(made.config.daemon.workspaceDir, "nouva"), { recursive: true });
    return { externalAgents: service };
  };
  return { deps, service: () => service };
}

/** A turn of a coding CLI's agent at a command, in a pipeline. */
async function atACommand() {
  const store = kept();
  const over = serviceOver(store, { FAKE_MODE: "command" });
  const bench = await pipelineBench({ agentToml: '[external]\ncli = "fake"\n', deps: over.deps });
  benches.push(bench);
  bench.pipeline.attach();
  bench.gateway.receive(envelope({ id: "m1", text: "cut the talk", timestamp: Date.now() }));
  await eventually(() => bench.events.list({ limit: 1_000 }).some((event) => JSON.stringify(event).includes("ffmpeg -i talk.mp4 cut.mp4")), 10_000, "the command running");
  return { bench, service: over.service(), store };
}

describe("a daemon stopping while a coding CLI runs a command", () => {
  test("told alone, it stops the turn as a restart once the wait for it is over: written down for the session", async () => {
    const { bench, store } = await atACommand();
    expect(await stopTurns({ pipeline: bench.pipeline, pauseMs: 100, abortMs: 10_000 })).toEqual({ paused: 0, aborted: 1 });
    expect(store.cuts).toEqual([CUT]);
    expect(bench.turns.forChat("telegram:main", "chat-1").map((turn) => turn.status)).toEqual(["interrupted"]);
  }, 30_000);

  test("its CLI stopped with it, the prompt ends before the turn is stopped: written down the same, and said to the session by the next process", async () => {
    const { bench, service, store } = await atACommand();
    const pid = (await service.connection(bench.registry.get("nouva")!)).pid!;
    const stopping = stopTurns({ pipeline: bench.pipeline, pauseMs: 10_000, abortMs: 10_000 });
    process.kill(pid, "SIGTERM");
    expect(await stopping).toEqual({ paused: 1, aborted: 0 });
    expect(store.cuts).toEqual([CUT]);
    expect(bench.turns.forChat("telegram:main", "chat-1").map((turn) => turn.status)).toEqual(["interrupted"]);
    await service.stopAll();

    // The daemon back: its CLI says its prompt back, so the chat shows what the session was told.
    const gateway = new FakeGateway();
    const next = await bench.reboot({ gateway, deps: serviceOver(store, { FAKE_MODE: "script", FAKE_SCRIPT: JSON.stringify([{ echo: true }]) }).deps });
    next.pipeline.attach();
    gateway.receive(envelope({ id: "m2", text: "why did you stop?", timestamp: Date.now() }));
    await eventually(() => gateway.sent.some((message) => message.text.includes("why did you stop?")), 10_000, "the answer after the restart");
    const said = gateway.sent.map((message) => message.text).join("\n");
    expect(said).toContain("[Nouride: the daemon restarted while you were working here, and stopped you with it. The step running then (`ffmpeg -i talk.mp4 cut.mp4`) was cut off by the restart: nobody refused it and the person did not stop you");
    expect(store.cuts.at(-1)).toEqual({});
  }, 30_000);

  test("its CLI killed with it, with no word on how its prompt ended: written down the same, and the person is told of no failure", async () => {
    const { bench, service, store } = await atACommand();
    const pid = (await service.connection(bench.registry.get("nouva")!)).pid!;
    const stopping = stopTurns({ pipeline: bench.pipeline, pauseMs: 10_000, abortMs: 10_000 });
    process.kill(pid, "SIGKILL");
    expect(await stopping).toEqual({ paused: 1, aborted: 0 });
    expect(store.cuts).toEqual([CUT]);
    expect(bench.turns.forChat("telegram:main", "chat-1").map((turn) => turn.status)).toEqual(["interrupted"]);
    const said = bench.gateway.sent.map((message) => message.text).join("\n");
    expect(said).toContain('I was interrupted by a restart before I could answer "cut the talk"');
    expect(said).not.toContain("stopped while it answered");
    // And its agent is not one that cannot answer: the CLI starts again with the daemon.
    expect(service.unavailable("nouva")).toBeNull();
  }, 30_000);

  test("a CLI that dies while the daemon runs on was stopped by nothing: its turn failed, and the person is told so", async () => {
    const { bench, service, store } = await atACommand();
    process.kill((await service.connection(bench.registry.get("nouva")!)).pid!, "SIGKILL");
    await eventually(() => bench.gateway.sent.some((message) => message.text.includes("Fake CLI stopped while it answered")), 10_000, "the chat told");
    expect(bench.turns.forChat("telegram:main", "chat-1").map((turn) => turn.status)).not.toContain("interrupted");
    expect(store.cuts).toEqual([]);
    expect(service.unavailable("nouva")).toContain("Fake CLI stopped while it answered");
  }, 30_000);
});
