/**
 * The models of an agent whose chats all go on after its CLI was updated. An update lets every agent's list go, and a
 * list was read only from a session that began new: Claude Code went to a version with a newer Opus, and an agent whose
 * chat was reopened had no model to pick on its Brain tab, `/model opus` in that chat was refused with "it offers none
 * to switch to", and the chat worked on with the Opus before while it was said to be on the default. Against the fake
 * CLI, started as a real process.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliRow } from "@nouride/acp";
import type { LoadedAgent } from "@nouride/shared";
import { privateWorkspace } from "@nouride/persona";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { externalInstructionsState, externalModelsState, externalSessionsState } from "@/commons/daemon-state.ts";
import type { StateRows } from "@/commons/daemon-state.store.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { stateRows } from "../helpers.ts";
import { stderrSaid } from "./fixtures/stderr.ts";

const FAKE = join(import.meta.dir, "fixtures/fake-cli.ts");
const OFFERED = [{ value: "small", current: "small" }, { value: "big" }];
const services: ExternalAgents[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.stopAll();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** An install's folder and state: a service made again over the same is a restart. */
function install() {
  const dir = mkdtempSync(join(tmpdir(), "external-reopened-"));
  dirs.push(dir);
  mkdirSync(privateWorkspace(dir, "coder"), { recursive: true });
  const state: StateRows = stateRows();
  return {
    start(env: Record<string, string> = {}): ExternalAgents {
      const row: CliRow = { id: "fake", name: "Fake CLI", command: process.execPath, args: [FAKE], install: "it is a test", versionArgs: ["--version"], env: { FAKE_MODE: "look", ...env }, instructionFile: "AGENTS.md" };
      const service = new ExternalAgents({ rows: () => [row], workspaceDir: () => dir, secretsFor: () => ({}), sessions: externalSessionsState(state), instructions: externalInstructionsState(state), models: externalModelsState(state) });
      services.push(service);
      return service;
    },
    agent: { config: { id: "coder", displayName: "Coder", external: { cli: "fake" } }, persona: { identity: "# IDENTITY\nCoder", soul: "Be brief." }, dir } as unknown as LoadedAgent,
  };
}

/** One message in the chat, on the model it picked there where it did; what the turn noted. */
async function message(service: ExternalAgents, agent: LoadedAgent, model?: string): Promise<string[]> {
  const notes: string[] = [];
  const req = { agent, toolset: { definitions: [], get: () => undefined }, history: [], userMessage: { role: "user", content: "hi" }, gateway: "telegram", gatewayId: "telegram:coder", chatId: "555", senderId: "555", senderName: "Mira", ...(model ? { model } : {}) } as unknown as TurnRequest;
  await service.runnerFor(agent, { onActivity: (kind: string, text: string) => void (kind === "note" && notes.push(text)) } as unknown as ExecutorDeps)!.run(req);
  return notes.filter((note) => note.includes("model"));
}

/** What the CLI was asked of its sessions and their models, once `want` such lines have come. */
const asked = async (service: ExternalAgents, agent: LoadedAgent, want: number) => (await stderrSaid(await service.connection(agent), (line) => /^(cwd|loaded|closed|model):/.test(line), want)).map((line) => line.replace(/^cwd:.*/, "opened"));

/** A chat with one turn behind it, its daemon stopped, and the agent's list let go as a CLI's update lets it go. */
async function updated() {
  const { start, agent } = install();
  const before = start();
  await message(before, agent);
  before.models.forget("coder");
  await before.stopAll();
  return { start, agent };
}

describe("a chat that goes on after its agent's CLI was updated", () => {
  test("its next message fills the agent's list, the default marked as a new session has it and not as the chat's", async () => {
    const { start, agent } = await updated();
    const service = start({ FAKE_RESUMED_ON: "big" });
    expect(service.models.of("coder")).toEqual([]);
    await message(service, agent);
    expect(service.models.of("coder")).toEqual(OFFERED);
    // The chat goes on in its own session; the one opened beside it for the list was closed.
    expect((await service.connection(agent)).sessionOf("telegram:coder|555")).toBe("s1");
    expect(await asked(service, agent, 4)).toEqual(["loaded:s1", "opened", "closed:s2", "model:small"]);
  });

  test("a model picked in it is set, at that same message", async () => {
    const { start, agent } = await updated();
    const service = start({ FAKE_RESUMED_ON: "small" });
    expect(await message(service, agent, "big")).toEqual([]);
    expect(await asked(service, agent, 4)).toEqual(["loaded:s1", "opened", "closed:s2", "model:big"]);
  });

  test("a CLI that offers no model is not asked for its list at each session it reopens", async () => {
    const { start, agent } = await updated();
    const service = start({ FAKE_RESUMED_ON: "small", FAKE_MODELS: "none" });
    await message(service, agent);
    expect(service.models.of("coder")).toEqual([]);
    expect(await asked(service, agent, 1)).toEqual(["loaded:s1"]);
  });
});

describe("a reopened session on another model than the chat is said to be on", () => {
  test("is put on the CLI's default once, where neither the chat nor the pack names one", async () => {
    // Picked in the chat, then taken back while the daemon was down; or the default of the version before.
    const { start, agent } = install();
    const before = start();
    await message(before, agent, "big");
    await before.stopAll();
    const service = start({ FAKE_RESUMED_ON: "big" });
    await message(service, agent);
    await message(service, agent);
    expect(await asked(service, agent, 2)).toEqual(["loaded:s1", "model:small"]);
  });
});
