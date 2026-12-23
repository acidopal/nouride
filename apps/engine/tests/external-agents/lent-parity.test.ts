/**
 * What a coding CLI is lent since 0.8.11 (RFC Part C §C.5): what a Nouride agent does that a CLI cannot do itself — a new
 * agent, the household's skills, an MCP server to add, a credential from chat kept, the conversation's earlier files —
 * each lent only where the agent's own toolset holds it, and each call met by the turn's own gate and approval. What
 * stays a Nouride agent's is still answered "not one of the tools Nouride lends". The toolset
 * is the registry's own, resolved from `"*"` as the loader writes it; the calls go through the executor's `ToolCaller`.
 * And `nouride`, Nouride's own command line: lent to the orchestrator alone until a person switched it on for another
 * agent on a coding CLI and nothing came of it, and since then lent as the rest are.
 *
 * And Nouride's own shell, files and web, beside the CLI's (`BESIDE_ITS_OWN`): left out as what a CLI does itself until
 * an agent moved from a model to a coding CLI could not use a credential kept for `curl`. Its CLI's shell is not handed
 * one, and `exec`, the tool that hands it, was switched on for it and lent to nobody.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeInstruction } from "@/modules/external-agents/instruction.ts";
import type { CliConnection } from "@/modules/external-agents/connection.ts";
import { BUILTIN_TOOLS } from "@nouride/persona";
import type { LoadedAgent, Tool, ToolContext } from "@nouride/shared";
import { LentTools, lends } from "@/modules/external-agents/lent-tools.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { resolveToolset } from "@/modules/tools/registry.ts";
import { retiredToolAnswer } from "@/modules/tools/fold.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { sleep } from "../wait.ts";

/** Nouride's own shell, files and web: lent beside the ones a CLI has of its own. */
const OWN_TOO = ["exec", "session", "read", "write", "edit", "glob", "grep", "web_fetch", "web_search"];

const PARITY = ["agent_create", "skill_write", "skill_search", "skill_install", "secret_save", "attachment_read"];

/** When each call that ran was made by the CLI, as the tool was handed it (`ToolContext.lentSince`). */
const since: (number | undefined)[] = [];
/** How long the stand-in person takes to answer. */
let answerAfterMs = 0;

/** A built-in stand-in: `agent_create` asks, as the real one does — on the fixed list, as `config`. */
function builtin(name: string, ran: string[]): Tool {
  return {
    definition: { name, description: `the ${name} tool`, parameters: { type: "object", properties: {} } },
    requiresApproval: name === "agent_create",
    ...(name === "agent_create" ? { gate: () => ({ action: "ask", grantable: false, hardline: true, hardlineClass: "config", reason: "it makes a new agent" }) } : {}),
    execute: async (_args: Record<string, unknown>, ctx: ToolContext) => (ran.push(`${name}:${ctx.agentId}:${ctx.lent ? "lent" : "own"}`), since.push(ctx.lentSince), { content: `${name} ran`, isError: false }),
  } as unknown as Tool;
}

function lentFor(enabled: readonly string[]) {
  const ran: string[] = [];
  const asked: string[] = [];
  const registry = new Map(BUILTIN_TOOLS.map((name) => [name, builtin(name, ran)] as const));
  // `"*"` as the loader writes it: every built-in named, `everyTool` set.
  const agent = { config: { id: "coder", displayName: "Coder", external: { cli: "fake" }, llm: { provider: "test", model: "m-default" }, workspaceRoots: [], tools: { enabled: [...enabled], everyTool: true, approvalRequired: [], blocked: [] } }, dir: "/w/coder" } as unknown as LoadedAgent;
  const toolset = resolveToolset(agent, registry, DEFAULT_CONFIG.security);
  const req = { agent, toolset, history: [], userMessage: { role: "user", content: "hi" }, gateway: "telegram", gatewayId: "telegram:coder", chatId: "555", chatType: "dm", senderId: "555", sessionId: "s1" } as unknown as TurnRequest;
  const deps = {
    approvals: { available: true, canAsk: () => true, request: async (ask: { tool: string }) => (asked.push(ask.tool), await sleep(answerAfterMs), { status: "approved", by: "555", decision: "allow-once" }) },
    approvalLevel: () => "balanced",
    onActivity: () => {},
  } as unknown as ExecutorDeps;
  const lent = new LentTools();
  const session = { agentId: "coder", key: "telegram:coder|555" };
  lent.begin(session.agentId, session.key, req, deps);
  return { lent, session, ran, asked };
}

describe("what a CLI is lent since 0.8.11", () => {
  test("on `\"*\"`: each of them", () => {
    const { lent, session } = lentFor(BUILTIN_TOOLS);
    const names = lent.definitions(session).map((definition) => definition.name);
    for (const name of PARITY) expect(names).toContain(name);
  });

  test("on `\"*\"`: Nouride's own shell, files and web too, beside the CLI's own", () => {
    const { lent, session } = lentFor(BUILTIN_TOOLS);
    const names = lent.definitions(session).map((definition) => definition.name);
    for (const name of OWN_TOO) expect(names).toContain(name);
    // Every built-in: a tool added later is lent, or named here with why not.
    expect(BUILTIN_TOOLS.filter((name) => !lends(name))).toEqual([]);
  });

  test("a lent `exec` runs as the turn's own call, marked lent: the tool that hands a command its credential", async () => {
    const { lent, session, ran } = lentFor(BUILTIN_TOOLS);
    expect(await lent.call(session, "exec", { command: "curl https://api.example" })).toMatchObject({ content: "exec ran", isError: false });
    expect(ran).toEqual(["exec:coder:lent"]);
  });

  test("an agent whose pack leaves `exec` out is not lent it, as any tool its toolset does not hold", async () => {
    const { lent, session, ran } = lentFor(BUILTIN_TOOLS.filter((name) => name !== "exec"));
    const names = lent.definitions(session).map((definition) => definition.name);
    expect(names).not.toContain("exec");
    expect(names).toContain("read");
    const call = await lent.call(session, "exec", { command: "id" });
    expect([call.isError, call.content.startsWith('Unknown tool "exec".')]).toEqual([true, true]);
    expect(ran).toEqual([]);
  });

  test("only what the agent's own toolset holds: one whose `[tools] enabled` leaves out `agent_create` is not lent it", async () => {
    const { lent, session, ran } = lentFor(BUILTIN_TOOLS.filter((name) => name !== "agent_create"));
    expect(lent.definitions(session).map((definition) => definition.name)).not.toContain("agent_create");
    const call = await lent.call(session, "agent_create", { id: "nexa" });
    expect(call.isError).toBe(true);
    expect(call.content).toStartWith('Unknown tool "agent_create".');
    expect(ran).toEqual([]);
  });

  test("a lent `agent_create` asks a person first, as a model's does — then runs as the turn's, marked lent", async () => {
    const { lent, session, ran, asked } = lentFor(BUILTIN_TOOLS);
    const call = await lent.call(session, "agent_create", { id: "nexa" });
    expect(asked).toEqual(["agent_create"]);
    expect(call).toMatchObject({ content: "agent_create ran", isError: false });
    // `ToolContext.lent`: what the tool answers over MCP is text alone, and a CLI's shell is its process's (§C.6, §C.7).
    expect(ran).toEqual(["agent_create:coder:lent"]);
  });

  test("a tool is handed when the CLI made the call, from before a person's answer was waited on", async () => {
    // What a tool that waits takes its time from (`lentLeft`): counted from after the answer, a command ran past the
    // minute its CLI gives the whole call.
    const { lent, session } = lentFor(BUILTIN_TOOLS);
    since.length = 0;
    answerAfterMs = 150;
    try {
      const before = Date.now();
      await lent.call(session, "agent_create", { id: "nexa" });
      const ranAt = Date.now();
      expect(since).toHaveLength(1);
      expect(since[0]).toBeGreaterThanOrEqual(before);
      // Before the answer: at least the answer's wait lies between the call and the tool's run.
      expect(ranAt - since[0]!).toBeGreaterThanOrEqual(140);
    } finally {
      answerAfterMs = 0;
    }
  });

  test("a name no tool has is not lent, and runs nothing", async () => {
    const { lent, session, ran } = lentFor(BUILTIN_TOOLS);
    expect(lends("house_lights")).toBe(false);
    expect(await lent.call(session, "house_lights", {})).toEqual({ content: "house_lights is not one of the tools Nouride lends", isError: true });
    expect(ran).toEqual([]);
  });

  test("a call by a name a tool had before is answered with what does its work now, and runs nothing", async () => {
    // It was answered "not one of the tools Nouride lends", as if the tool had been taken from the agent: a CLI that
    // remembered `send_message` from an older session, or read it in a skill, was never told it is `send` now.
    const { lent, session, ran } = lentFor(BUILTIN_TOOLS);
    expect(lends("send_message")).toBe(false);
    expect(await lent.call(session, "send_message", { to: "telegram:coder|814", text: "hi" })).toEqual({ content: retiredToolAnswer("send_message", [{ name: "send" }])!, isError: true });
    expect((await lent.call(session, "update", {})).content).toBe(
      '`update` is `nouride` with args ["update"] (it checks; ["update", "--start", "--then", "<what you check when you are back>"] takes it) now. Nothing was done: make the call again that way.',
    );
    expect(ran).toEqual([]);
    // Where the agent does not hold what the tool became, there is nothing to send it to.
    const without = lentFor(BUILTIN_TOOLS.filter((name) => name !== "nouride"));
    expect(await without.lent.call(without.session, "update", {})).toEqual({ content: "update is not one of the tools Nouride lends", isError: true });
  });

  test("an agent on a CLI is lent `nouride` where its own toolset holds it, the orchestrator or not, and nothing else of those", async () => {
    // The tool was switched on for an agent on Claude Code that is not the orchestrator, and it was not lent: the
    // switch did nothing, and the skill that needs the tool was shown as on for it.
    const holds = lentFor(BUILTIN_TOOLS);
    const names = holds.lent.definitions(holds.session).map((definition) => definition.name);
    expect(names).toContain("nouride");
    expect(await holds.lent.call(holds.session, "nouride", { args: ["agents"] })).toMatchObject({ content: "nouride ran", isError: false });
    expect(holds.ran).toEqual(["nouride:coder:lent"]);
    expect([lends("nouride"), lends("ask_agent")]).toEqual([true, true]);
    // Its pack leaves the tool out: not lent, as any tool its toolset does not hold.
    const without = lentFor(BUILTIN_TOOLS.filter((name) => name !== "nouride"));
    expect(without.lent.definitions(without.session).map((definition) => definition.name)).not.toContain("nouride");
    const call = await without.lent.call(without.session, "nouride", { args: ["agents"] });
    expect([call.isError, call.content.startsWith('Unknown tool "nouride".')]).toEqual([true, true]);
    expect(without.ran).toEqual([]);
  });
});

describe("what its instructions say Nouride's server does", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  test("the conversation's earlier files, a credential kept, a sign-in copied, the household's skills, a new agent, an MCP server", async () => {
    const folder = mkdtempSync(join(tmpdir(), "lent-instructions-"));
    dirs.push(folder);
    const agent = { config: { displayName: "Coder" }, persona: { identity: "# IDENTITY" } } as unknown as LoadedAgent;
    // An agent lent `attachment_read`: its file names it. One that is not is told of none (`prompt-names-held-tools.test.ts`).
    await writeInstruction(agent, { row: { name: "Claude Code", instructionFile: "CLAUDE.md" }, launch: {} } as unknown as CliConnection, folder, { attachments: true });
    expect(readFileSync(join(folder, "CLAUDE.md"), "utf8")).toContain(
      "sending a message or a file, a file sent earlier in this conversation (`attachment_read`), keeping a credential sent in chat (`secret_save`), a copy of another agent's sign-in to a site (`agent_copy`), skills in the household's pool, a new agent, and an MCP server to add.",
    );
  });
});
