/**
 * An agent's `nouride agent machine-group add|rm` asks an admin first, at every approval level, `trusted` too, whether
 * it asks for itself or for another agent: a group of the machine's is given by root, and `docker` is the whole
 * machine. The question says in a sentence which agent gets or loses what, that the asker asks it for itself where it
 * does, and for a group whose members control the machine, that too. What could not be given is refused before anyone
 * is asked.
 *
 * Wired as the daemon wires it: the agent's own `nouride` tool over `exec`'s gate through the executor's caller, and
 * the real approval gate on a migrated database for who may answer.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askedAtEveryLevel, autoApprovable, skipsApproval } from "@nouride/policy";
import { openDatabase, type SqliteDb } from "@nouride/runtime";
import { adminOnly, adminOnlyNotice, type ApprovalRequest, type Tool, type ToolCall, type ToolContext } from "@nouride/shared";
import { migrate } from "@/db/index.ts";
import { answerApproval } from "@/modules/hooks/pending.ts";
import type { HookContext } from "@/modules/hooks/registry.ts";
import { ToolCaller } from "@/modules/llm/executor/tool-caller.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import type { ApprovalAsk } from "@/modules/tools/approval.ts";
import { SqliteApprovalGate } from "@/modules/tools/approvals.store.ts";
import { createExecTool } from "@/modules/tools/builtins/exec.ts";
import { machineGroupAsked } from "@/modules/tools/builtins/machine-group-asked.ts";
import { createNourideCliTool, type NourideCliOptions } from "@/modules/tools/builtins/nouride-cli.ts";
import { eventually, fakeAgent } from "../helpers.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "machine-group-ask-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in for the CLI that leaves a mark when it runs, so "not run" is something a test can see. */
function stubCli(): { binary: string; ran: () => boolean } {
  const binary = join(dir, "nouride");
  const mark = join(dir, "ran");
  writeFileSync(binary, `#!/bin/sh\necho "$*" > "${mark}"\n`);
  chmodSync(binary, 0o755);
  return { binary, ran: () => existsSync(mark) };
}

type Level = "careful" | "balanced" | "trusted";

/** `nouva`'s `nouride` call through the executor's own caller, at `level`, with every question answered `answer`. */
async function nouvaRuns(args: string[], level: Level, answer: "approved" | "denied" = "denied", refused?: NourideCliOptions["machineGroupRefused"]) {
  const { binary, ran } = stubCli();
  const exec = createExecTool({ timeoutMs: 15_000, maxOutputBytes: 200_000, blocked: [], policy: { blocked: [] } });
  const tool = createNourideCliTool({ exec, installDir: dir, command: binary, ...(refused ? { machineGroupRefused: refused } : {}) });
  const asks: ApprovalAsk[] = [];
  const toolset = {
    definitions: [tool.definition],
    get: (name: string): Tool | undefined => (name === "nouride" ? tool : undefined),
    requiresApproval: () => true,
    parallelSafe: () => false,
    gate: (_name: string, callArgs: Record<string, unknown>, callCtx: ToolContext) => tool.gate!(callArgs, callCtx),
  };
  const approvals = {
    available: true,
    request: async (ask: ApprovalAsk) => {
      asks.push(ask);
      return answer === "approved" ? { status: "approved", by: "gading", decision: "allow-once" } : { status: "denied" };
    },
  };
  const caller = new ToolCaller({ approvalLevel: () => level, approvals } as unknown as ExecutorDeps);
  const req = {
    toolset,
    agent: fakeAgent({ config: { id: "nouva" } as never, dir: join(dir, "workspace") }),
    sessionId: "ses_1",
    chatId: "555",
    gateway: "telegram",
    gatewayId: "telegram:nouva",
    senderId: "555",
    chatType: "dm",
    workspaceRoots: [dir],
  } as unknown as TurnRequest;
  const call: ToolCall = { id: "c1", name: "nouride", arguments: { args } };
  const result = await caller.run(req, call, 8_000);
  return { result, asks, ran: ran() };
}

const LEVELS: Level[] = ["careful", "balanced", "trusted"];

describe("an agent's change to a machine's group, asked at every level", () => {
  test.each(LEVELS)("at %s: given to another agent, one question of an admin's, never granted, not run on a no", async (level) => {
    const { result, asks, ran } = await nouvaRuns(["agent", "machine-group", "add", "nadine", "docker"], level);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({ tool: "nouride", hardlineClass: "machine-group", autoCoverable: false, grantable: false });
    expect(asks[0]!.reason).toBe(
      "nouva asks to put nadine in this machine's `docker` group: nadine's commands can then do what that group may. With `docker`, nadine can control the whole machine",
    );
    expect(result.isError).toBe(true);
    expect(ran).toBe(false);
  });

  test.each(LEVELS)("at %s: for itself, and taken away, asked the same", async (level) => {
    const own = await nouvaRuns(["agent", "machine-group", "add", "nouva", "docker"], level);
    expect(own.asks.map((ask) => ask.hardlineClass)).toEqual(["machine-group"]);
    expect(own.ran).toBe(false);
    const taken = await nouvaRuns(["agent", "machine-group", "rm", "nadine", "docker"], level);
    expect(taken.asks.map((ask) => ask.hardlineClass)).toEqual(["machine-group"]);
    expect(taken.ran).toBe(false);
  });

  test("approved by a person, it runs; and the class is one no level answers by itself", async () => {
    const { asks, ran } = await nouvaRuns(["agent", "machine-group", "add", "nadine", "docker"], "trusted", "approved");
    expect(asks).toHaveLength(1);
    expect(ran).toBe(true);
    expect(askedAtEveryLevel("machine-group")).toBe(true);
    expect(autoApprovable("machine-group")).toBe(false);
    for (const level of LEVELS) expect(skipsApproval(level, "machine-group")).toBe(false);
  });

  test("the list changes nothing, and trusted runs it unasked", async () => {
    const { asks, ran } = await nouvaRuns(["agent", "machine-group", "list", "nadine"], "trusted");
    expect({ asked: asks.length, ran }).toEqual({ asked: 0, ran: true });
  });

  test("what could not be given is refused before anyone is asked, in the sentence the daemon gives", async () => {
    const seen: unknown[] = [];
    const refused: NourideCliOptions["machineGroupRefused"] = (agent, group, change) => (seen.push([agent, group, change]), "This machine has no group named docker.");
    const { result, asks, ran } = await nouvaRuns(["agent", "machine-group", "add", "nadine", "docker"], "trusted", "approved", refused);
    expect(seen).toEqual([["nadine", "docker", "add"]]);
    expect(asks).toEqual([]);
    expect(ran).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.content).toContain("This machine has no group named docker.");
    expect(result.content).not.toContain("docker..");
  });
});

describe("the question's sentence", () => {
  const asked = (args: string[], asker = "nouva") => machineGroupAsked(["agent", "machine-group", ...args], asker);

  test("for itself: said so, and the whole machine named for docker, lxd and disk", () => {
    expect(asked(["add", "nouva", "docker"])).toBe(
      "nouva asks, for itself, to be put in this machine's `docker` group: its commands can then do what that group may. With `docker`, nouva can control the whole machine",
    );
    for (const group of ["lxd", "disk"]) expect(asked(["add", "nouva", group])).toEndWith(`With \`${group}\`, nouva can control the whole machine`);
  });

  test("any other group: what it does, and no word of the whole machine", () => {
    expect(asked(["add", "nadine", "video"])).toBe("nouva asks to put nadine in this machine's `video` group: nadine's commands can then do what that group may");
    expect(asked(["add", "nouva", "render"])).toBe("nouva asks, for itself, to be put in this machine's `render` group: its commands can then do what that group may");
  });

  test("taken away: who loses it, for itself or another, and never the whole machine's line", () => {
    expect(asked(["rm", "nadine", "docker"])).toBe("nouva asks to take nadine out of this machine's `docker` group: nadine's commands can then no longer do what that group may");
    expect(asked(["rm", "nouva", "docker"])).toBe("nouva asks, for itself, to leave this machine's `docker` group: its commands can then no longer do what that group may");
  });

  test("a flag among the words is not the agent or the group; any other command, or one missing a word, has no sentence", () => {
    expect(asked(["add", "--json", "nadine", "docker"])).toBe(asked(["add", "nadine", "docker"]));
    expect(asked(["list", "nadine"])).toBeNull();
    expect(asked(["add", "nadine"])).toBeNull();
    expect(asked(["add", "nadine", "docker", "video"])).toBeNull();
    expect(machineGroupAsked(["agent", "folder", "add", "nadine", "/srv/x"], "nouva")).toBeNull();
  });
});

describe("only an admin answers it", () => {
  let db: SqliteDb;
  let gate: SqliteApprovalGate;
  const DM = { gatewayId: "telegram:bot", chatId: "dm-alice" };

  beforeEach(async () => {
    db = openDatabase(join(dir, "t.db"));
    await migrate(db);
    gate = new SqliteApprovalGate({ db, timeoutMs: 60_000 });
  });
  afterEach(() => {
    gate.shutDown();
    db.close();
  });

  async function asked(): Promise<ApprovalRequest> {
    void gate
      .request({
        agentId: "nouva",
        ...DM,
        gateway: "telegram",
        senderId: "alice",
        tool: "nouride",
        params: { args: ["agent", "machine-group", "add", "nadine", "docker"] },
        grantable: false,
        autoCoverable: false,
        hardlineClass: "machine-group",
        reason: "nouva asks to put nadine in this machine's `docker` group",
      })
      .catch(() => {});
    await eventually(() => gate.pendingForChat("nouva", DM.gatewayId, DM.chatId).length > 0, 4_000, "the question asked");
    return gate.pendingForChat("nouva", DM.gatewayId, DM.chatId).at(-1)!;
  }

  function said(senderId: string, admin: boolean): HookContext {
    return {
      gatewayId: DM.gatewayId,
      chatId: DM.chatId,
      senderId,
      agent: { config: { id: "nouva" } },
      envelope: { chatType: "dm", gatewayId: DM.gatewayId, chatId: DM.chatId, senderId },
      deps: { approvals: gate, registry: { enabled: () => [{ config: { id: "nouva" } }] }, isAdmin: () => admin },
    } as unknown as HookContext;
  }

  test("the person in the chat is told so, their request stays, and an admin answers it", async () => {
    const request = await asked();
    expect(adminOnly(request)).toBe(true);
    expect(adminOnlyNotice(request)).toBe("Only an admin can answer this one: it changes which of this machine's groups an agent's user is in.");
    expect((await answerApproval(said("alice", false), "allow-once")).reply).toBe("Only an admin can answer this one: it changes which of this machine's groups an agent's user is in.");
    expect(gate.get(request.id)?.status).toBe("pending");
    expect((await answerApproval(said("alice", true), "deny")).reply).toBe(`Denied \`${request.id}\`.`);
    expect(gate.get(request.id)?.status).toBe("denied");
  });
});
