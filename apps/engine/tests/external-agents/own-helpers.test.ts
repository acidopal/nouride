/**
 * The helpers a coding CLI starts itself and leaves at work in its background (`own-helpers.ts`): Claude Code's
 * `Agent` call with `run_in_background` went on inside the CLI after its prompt had ended, with no command under the
 * CLI and no step open. The chat's strip said nothing of it, and a restart or an update that found the CLI quiet
 * stopped it, and the helper with it.
 *
 * What the connector says of them by itself; then against the fake CLI, started as a real process, which says its
 * helpers only where its session was opened asked to.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliRow, SaidHelpers } from "@nouride/acp";
import type { LoadedAgent } from "@nouride/shared";
import { privateWorkspace } from "@nouride/persona";
import { externalSessionsState } from "@/commons/daemon-state.ts";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { LeftRunning } from "@/modules/external-agents/left-running.ts";
import { helpersIn, OwnHelpers } from "@/modules/external-agents/own-helpers.ts";
import { runningSaid } from "@/modules/hooks/builtins/running.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { runningIn } from "@/modules/pipeline/running-here.ts";
import { stateRows } from "../helpers.ts";

const HERE = { agentId: "coder", gatewayId: "telegram:coder", chatId: "555" };

describe("a CLI's own helpers at work, as its connector says them", () => {
  test("all of a session's each time: one said before keeps its start, one no longer said is gone, a session let go takes its own", () => {
    let now = 1_000;
    const helpers = new OwnHelpers(() => now);
    helpers.said(null);
    expect(helpers.running).toBe(0);
    helpers.said({ sessionId: "s1", helpers: [{ id: "a", title: "Read the logs" }] });
    now = 5_000;
    helpers.said({ sessionId: "s1", helpers: [{ id: "a", title: "Read the logs" }, { id: "b", title: "Count the rows" }] });
    helpers.said({ sessionId: "s2", helpers: [{ id: "c", title: "Write the report" }] });
    expect(helpers.sessions()).toEqual([
      ["s1", [{ id: "a", title: "Read the logs", startedAt: 1_000 }, { id: "b", title: "Count the rows", startedAt: 5_000 }]],
      ["s2", [{ id: "c", title: "Write the report", startedAt: 5_000 }]],
    ]);
    expect(helpers.running).toBe(3);
    helpers.said({ sessionId: "s1", helpers: [{ id: "b", title: "Count the rows" }] });
    expect(helpers.running).toBe(2);
    helpers.said({ sessionId: "s1", helpers: [] });
    expect(helpers.sessions().map(([session]) => session)).toEqual(["s2"]);
    helpers.forget("s2");
    expect(helpers.running).toBe(0);
  });

  test("a row each for the chat its session answers: none for another chat, a session that answers none, or a CLI that is gone", () => {
    const helpers = new OwnHelpers(() => 7_000);
    helpers.said({ sessionId: "s1", helpers: [{ id: "a", title: "Read the logs" }] });
    helpers.said({ sessionId: "s9", helpers: [{ id: "z", title: "A mission's own" }] });
    const running = new Map([["coder", { pid: 4242 as number | undefined, row: { name: "Claude Code" }, helpers }]]);
    const chatOf = (key: string) => (key === "coder|s1" ? HERE : undefined);
    expect(helpersIn(running, chatOf, HERE.gatewayId, HERE.chatId)).toEqual([{ group: 0, line: "Read the logs", startedAt: 7_000, agentId: "coder", cli: "Claude Code", helper: "a", place: HERE }]);
    expect(helpersIn(running, chatOf, HERE.gatewayId, "556")).toEqual([]);
    running.get("coder")!.pid = undefined;
    expect(helpersIn(running, chatOf, HERE.gatewayId, HERE.chatId)).toEqual([]);
  });

  test("counted with the commands its CLI runs, so a restart that was asked for waits for one, and for nothing once it ended", () => {
    const helpers = new OwnHelpers();
    const left = new LeftRunning(undefined, () => 0);
    const cli = { pid: 4242, helpers, row: { name: "Claude Code" }, lastUsed: 900 };
    const running = [["coder", cli]] as never;
    expect(left.working(running, 1_000)).toEqual([]);
    helpers.said({ sessionId: "s1", helpers: [{ id: "a", title: "Read the logs" }] });
    expect(left.commandsOf(cli)).toBe(1);
    expect(left.working(running, 2_000)).toEqual([{ id: "cli:coder", command: "coder's Claude Code", startedAt: 900 }]);
    helpers.said({ sessionId: "s1", helpers: [] });
    // Half a minute past its end, while the CLI says what came of it, as past a command's.
    expect(left.working(running, 3_000)).toHaveLength(1);
    expect(left.working(running, 2_000 + 30_001)).toEqual([]);
  });

  test("a helper's row on its chat's strip and in `/status`: named for its CLI, at work, with no page and no stop", () => {
    const left = [{ agentId: "coder", cli: "Claude Code", group: 0, line: "Read the logs", startedAt: 1_800_000_000_000, helper: "a5b3" }];
    const here = runningIn({ cliLeft: () => left }, { gatewayId: HERE.gatewayId, chatId: HERE.chatId, agents: ["coder"] });
    expect(here.rows).toEqual([{ id: "cli:coder:helper:a5b3", command: "helper: Read the logs", kind: "helper", task: "Read the logs", state: "working", startedAt: 1_800_000_000_000, agentId: "coder", cli: "Claude Code", stoppable: false }]);
    expect(runningSaid(here, (id) => id, 1_800_000_060_000)).toEqual(["Running from this chat (1):", "- A helper of Claude Code's own · 1m · working: Read the logs"]);
  });
});

const FAKE = join(import.meta.dir, "fixtures/fake-cli.ts");
const services: ExternalAgents[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.stopAll();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The fake CLI's row: `asked`, with how its connector is asked for its helpers and how its answer is read. */
const row = (asked: boolean): CliRow => ({
  id: "fake",
  name: "Fake CLI",
  command: process.execPath,
  args: [FAKE],
  install: "it is a test",
  versionArgs: ["--version"],
  profileEnv: "FAKE_HOME",
  env: { FAKE_MODE: "forks" },
  modes: { folder: "yolo", risky: "default", all: "default" },
  instructionFile: "AGENTS.md",
  ...(asked ? { background: { meta: { fake: { saysHelpers: true } }, read: (method: string, params: unknown) => (method === "_fake/helpers" ? (params as SaidHelpers) : null) } } : {}),
});

function start(asked: boolean): { service: ExternalAgents; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "external-helpers-"));
  dirs.push(dir);
  mkdirSync(privateWorkspace(dir, "coder"), { recursive: true });
  const service = new ExternalAgents({ rows: () => [row(asked)], workspaceDir: () => dir, secretsFor: () => ({}), sessions: externalSessionsState(stateRows()), commandsUnder: () => 0, commandsListed: () => [] });
  services.push(service);
  return { service, dir };
}

const agent = (dir: string) => ({ config: { id: "coder", displayName: "Coder", external: { cli: "fake" } }, persona: { identity: "# IDENTITY\nCoder", soul: "Be brief." }, dir }) as unknown as LoadedAgent;

/** A turn in the agent's chat 555, or in what `over` says. */
function turn(service: ExternalAgents, dir: string, text: string, over: Record<string, unknown> = {}) {
  const req = { agent: agent(dir), toolset: { definitions: [], get: () => undefined }, history: [], userMessage: { role: "user", content: text }, gateway: "telegram", gatewayId: HERE.gatewayId, chatId: HERE.chatId, senderId: "555", senderName: "Mira", ...over } as unknown as TurnRequest;
  return service.runnerFor(agent(dir), {} as ExecutorDeps)!.run(req);
}

describe("a helper a CLI left at work past its answer", () => {
  test("is a row in the chat it was started from, holds a restart and the idle stop, and is gone once the CLI says it ended", async () => {
    const { service, dir } = start(true);
    expect((await turn(service, dir, "count slowly")).text).toBe("Started.");
    const rows = service.leftIn(HERE.gatewayId, HERE.chatId);
    expect(rows.map(({ startedAt: _, ...rest }) => rest)).toEqual([{ group: 0, line: "Slow count", agentId: "coder", cli: "Fake CLI", helper: "t1", place: HERE }]);
    expect(service.leftNow()).toEqual(rows);
    expect(Math.abs(Date.now() - rows[0]!.startedAt!)).toBeLessThan(60_000);
    // Another chat of the agent's has no row of it.
    expect(service.leftIn(HERE.gatewayId, "556")).toEqual([]);
    expect(service.working().map((job) => job.id)).toEqual(["cli:coder"]);
    // Quiet for a day: stopped, the CLI would take its helper with it.
    expect(await service.stopIdle(Date.now() + 24 * 60 * 60_000)).toBe(0);
    expect((await turn(service, dir, "end it")).text).toBe("Ended.");
    expect(service.leftIn(HERE.gatewayId, HERE.chatId)).toEqual([]);
    expect(service.working(Date.now() + 31_000)).toEqual([]);
    expect(await service.stopIdle(Date.now() + 24 * 60 * 60_000)).toBe(1);
  });

  test("started in a session that answers no chat of the agent's, another agent's ask: no chat's row, a row of Helpers', and a restart waits all the same", async () => {
    const { service, dir } = start(true);
    expect((await turn(service, dir, "count slowly", { asked: { by: "nova" } })).text).toBe("Started.");
    expect(service.leftIn(HERE.gatewayId, HERE.chatId)).toEqual([]);
    expect(service.leftNow().map((one) => [one.line, one.place])).toEqual([["Slow count", HERE]]);
    expect(service.working().map((job) => job.id)).toEqual(["cli:coder"]);
  });

  test("a CLI whose row says no way to ask is asked nothing, and says nothing: no row, as before", async () => {
    const { service, dir } = start(false);
    expect((await turn(service, dir, "count slowly")).text).toBe("Started.");
    expect(service.leftIn(HERE.gatewayId, HERE.chatId)).toEqual([]);
    expect(service.working(Date.now() + 31_000)).toEqual([]);
  });
});
