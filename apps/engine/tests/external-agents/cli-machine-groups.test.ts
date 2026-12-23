/**
 * A group of the machine's given to an agent's user, and its coding CLI: a process keeps the groups it started with, so
 * a CLI started before the change runs its commands without the group (or still with it). It is started again at the
 * agent's next turn when the pack's list changed, and stopped at once where nothing of the agent is at work in it; at
 * work, it is left to that next turn.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliRow } from "@nouride/acp";
import { privateWorkspace } from "@nouride/persona";
import { spawnLongLived, type LongLivedProcess } from "@nouride/runtime";
import type { LoadedAgent } from "@nouride/shared";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { eventually } from "../wait.ts";
import { clockDeps } from "./fixtures/clock.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Each prompt says "Working.", takes `ms`, then "Done.". */
const row = (ms: number): CliRow => ({
  id: "fake",
  name: "Fake CLI",
  command: process.execPath,
  args: [join(import.meta.dir, "fixtures/fake-cli.ts")],
  install: "it is a test",
  versionArgs: ["--version"],
  env: { FAKE_MODE: "script", FAKE_SCRIPT: JSON.stringify([{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Working. " } }, { sleep: ms }, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } }]) },
  modes: { folder: "yolo", risky: "default", all: "default" },
  instructionFile: "AGENTS.md",
});

function setup(ms = 0) {
  const dir = mkdtempSync(join(tmpdir(), "external-machine-groups-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(privateWorkspace(dir, "coder"), { recursive: true });
  /** Each process of the CLI started. */
  const started: LongLivedProcess[] = [];
  const service = new ExternalAgents({
    rows: () => [row(ms)],
    workspaceDir: () => dir,
    secretsFor: () => ({}),
    sessions: { load: () => ({}), save: () => {} },
    spawn: (cmd, opts) => {
      const child = spawnLongLived(cmd, opts);
      started.push(child);
      return child;
    },
  });
  cleanups.push(() => service.stopAll());
  const said: string[] = [];
  /** The agent as its pack loads with these groups: a reload hands every turn after it a new one. */
  const turn = (machineGroups: string[], chatId: string) => {
    const agent = { config: { id: "coder", displayName: "Coder", external: { cli: "fake" }, ...(machineGroups.length > 0 ? { machineGroups } : {}) }, persona: { identity: "" }, dir } as unknown as LoadedAgent;
    const runner = service.runnerFor(agent, { ...clockDeps, onActivity: () => {}, onText: (delta: string) => void said.push(delta) } as unknown as ExecutorDeps)!;
    return runner.run({ agent, toolset: { definitions: [], get: () => undefined }, history: [], userMessage: { role: "user", content: "go" }, gateway: "telegram", gatewayId: "telegram:coder", chatId, chatType: "dm", senderId: "555", senderName: "Mira" } as unknown as TurnRequest);
  };
  return { service, started, said, turn };
}

describe("its CLI, started again when its user's groups changed", () => {
  test("a group given since, or taken away: the next turn's CLI is a new process; unchanged, the same one goes on", async () => {
    const { started, turn } = setup();
    await turn([], "555");
    await turn([], "555");
    expect(started).toHaveLength(1);
    await turn(["docker"], "555");
    expect(started).toHaveLength(2);
    await turn(["docker"], "555");
    expect(started).toHaveLength(2);
    await turn([], "555");
    expect(started).toHaveLength(3);
  });

  test("stopped at once where nothing of the agent is at work in it, and started at its next message", async () => {
    const { service, started, turn } = setup();
    expect(await service.restartIdle("coder")).toBe("none");
    await turn([], "555");
    expect(await service.restartIdle("coder")).toBe("now");
    // The process itself ended, not only forgotten: left running, it would go on with the groups it started with.
    let ended = false;
    void started[0]!.exited.then(() => (ended = true));
    await eventually(() => ended, 3_000, "the stopped CLI's process ended");
    expect(await service.restartIdle("coder")).toBe("none");
    await turn([], "555");
    expect(started).toHaveLength(2);
  });

  test("at work, it is left, and its prompt ends as it would have", async () => {
    const { service, started, said, turn } = setup(600);
    const long = turn([], "777");
    await eventually(() => said.join("").includes("Working."), 3_000, "the prompt under way");
    expect(await service.restartIdle("coder")).toBe("next-turn");
    await long;
    expect(said.join("")).toContain("Done.");
    expect(started).toHaveLength(1);
  });
});
