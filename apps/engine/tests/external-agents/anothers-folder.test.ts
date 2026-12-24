/**
 * A coding CLI's request that names another agent's private folder, where the agents share one user: an admin's question
 * on every preset. On *Free in its folder* the preset had said yes to it by itself, as to anything else the CLI asked.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliRow, PermissionOption, ToolCall } from "@nouride/acp";
import type { LoadedAgent } from "@nouride/shared";
import type { OwnFolders } from "@nouride/policy";
import { privateWorkspace } from "@nouride/persona";
import { runAgentCommandsThrough } from "@nouride/runtime";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { askPermission } from "@/modules/external-agents/permission.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import type { ApprovalAsk, ApprovalGate } from "@/modules/tools/approval.ts";
import { othersBeside } from "@/modules/tools/shared-user.ts";
import { stderrSaid } from "./fixtures/stderr.ts";

const OPTIONS: PermissionOption[] = [
  { optionId: "once", name: "Allow", kind: "allow_once" },
  { optionId: "always", name: "Always", kind: "allow_always" },
  { optionId: "no", name: "Reject", kind: "reject_once" },
];
const ALL = "/w/.nouride/workspace/private";
const NASH = { privateDir: `${ALL}/nash`, beside: () => ["fina"], folders: ["/srv/site"] };
const WHY = "it names fina's private folder, which is closed to every other agent";

/** What a person is asked about a CLI's call, and what the CLI hears; the person says no. */
async function asked(call: Partial<ToolCall>, more: Partial<Parameters<typeof askPermission>[0]> = {}, own: OwnFolders | null = NASH) {
  const asks: ApprovalAsk[] = [];
  const approvals = { available: true, request: async (ask: ApprovalAsk) => (asks.push(ask), { status: "denied", by: "555" }) } as unknown as ApprovalGate;
  const request = { sessionId: "s1", toolCall: { toolCallId: "t1", ...call }, options: OPTIONS };
  const answer = await askPermission({ cli: "claude-code", cliName: "Claude Code", request, asked: { agentId: "nash", chatId: "1", gateway: "telegram", gatewayId: "telegram:nash", senderId: "555" }, approvals, waiting: () => {}, ...(own ? { own } : {}), folder: NASH.privateDir, ...more });
  return { ask: asks[0], heard: answer.outcome === "selected" ? answer.optionId : answer.outcome };
}
const bash = (command: string): Partial<ToolCall> => ({ name: "Bash", kind: "execute", title: command, rawInput: { command } });

describe("a coding CLI's call that names another agent's private folder", () => {
  test("is an admin's to answer on Free in its folder too, with no always, and says whose folder it is", async () => {
    const { ask, heard } = await asked(bash(`cp ${ALL}/fina/trip.md .`), { free: true });
    expect(ask).toMatchObject({ tool: "claude-code:Bash", hardlineClass: "agent-copy", grantable: false, autoCoverable: false, reason: `Claude Code asks to run this command: ${WHY}` });
    expect(heard).toBe("no");
  });

  test("is found in whatever the call names: a relative path, a file tool's, a folder it runs in, a place it lists, a title alone", async () => {
    for (const call of [
      bash("cat ../fina/trip.md"),
      { name: "Read", kind: "read", title: "Read trip.md", rawInput: { file_path: `${ALL}/fina/trip.md` } },
      { name: "shell", kind: "execute", title: "ls", rawInput: { command: ["bash", "-lc", "ls"], cwd: `${ALL}/fina` } },
      { name: "shell", kind: "execute", title: "Run it", rawInput: { command: ["cat", `${ALL}/fina/trip.md`] } },
      { kind: "edit", title: "Edit trip.md", locations: [{ path: `${ALL}/fina/trip.md` }] },
      { kind: "execute", title: `cat ${ALL}/fina/trip.md` },
    ] as Partial<ToolCall>[]) {
      const { ask } = await asked(call, { free: true });
      expect([call.title, ask?.hardlineClass]).toEqual([call.title, "agent-copy"]);
      expect(ask?.reason).toEndWith(`: ${WHY}`);
    }
  });

  test("the orchestrator's too is asked as this, which an admin answers as it answers its own", async () => {
    expect((await asked(bash(`cat ${ALL}/fina/trip.md`), { admin: true })).ask?.hardlineClass).toBe("agent-copy");
    expect((await asked(bash("git push"), { admin: true })).ask?.hardlineClass).toBe("orchestrator-cli");
  });

  test("anything else on Free in its folder is still answered by the preset: its own folder, and a note that speaks of another's", async () => {
    for (const call of [
      bash(`cat ${ALL}/nash/notes.md && ls ./site`),
      { name: "Write", kind: "edit", title: "Write notes.md", rawInput: { file_path: `${ALL}/nash/notes.md`, content: `Fina keeps it in ${ALL}/fina/trip.md` } },
      { name: "Edit", kind: "edit", title: "Edit notes.md", rawInput: { file_path: `${ALL}/nash/notes.md`, old_string: "x", new_string: `${ALL}/fina` } },
    ] as Partial<ToolCall>[]) {
      expect(await asked(call, { free: true })).toEqual({ ask: undefined, heard: "once" });
    }
  });

  test("a call of Nouride's own tool is not asked here: its own gate asks when it arrives", async () => {
    expect(await asked({ name: "mcp__nouride__exec", kind: "execute", title: "exec", rawInput: { command: `cat ${ALL}/fina/trip.md` } }, { lent: true })).toEqual({ ask: undefined, heard: "once" });
  });

  test("where nothing says which folder is the agent's, each its own user, it is asked as before", async () => {
    const { ask } = await asked(bash(`cat ${ALL}/fina/trip.md`), {}, null);
    expect([ask?.hardlineClass, ask?.grantable, ask?.reason]).toEqual([undefined, true, "Claude Code asks to run this command"]);
  });
});

describe("a turn on a coding CLI", () => {
  const FAKE = join(import.meta.dir, "fixtures/fake-cli.ts");
  const services: ExternalAgents[] = [];
  const dirs: string[] = [];
  afterEach(async () => {
    runAgentCommandsThrough(null);
    for (const service of services.splice(0)) await service.stopAll();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** What a start leaves for the next: each conversation's session, and what it was opened on. */
  interface Kept {
    sessions: Record<string, string>;
    instructions: Record<string, string>;
  }

  /** One turn of an agent on Free in its folder, its CLI asking to run `command`: what was asked, and what its CLI said. */
  async function run(command: (workspace: string) => string, given: string[] = [], workspace = mkdtempSync(join(tmpdir(), "external-anothers-")), kept: Kept = { sessions: {}, instructions: {} }) {
    dirs.push(workspace);
    for (const id of ["nash", "fina"]) mkdirSync(privateWorkspace(workspace, id), { recursive: true });
    const row: CliRow = { id: "fake", name: "Fake CLI", command: process.execPath, args: [FAKE], install: "it is a test", versionArgs: ["--version"], profileEnv: "FAKE_HOME", env: { FAKE_MODE: "", FAKE_RUNS: command(workspace) }, modes: { folder: "yolo", risky: "default", all: "default" }, instructionFile: "AGENTS.md", asksAbout: (folders) => ({ fake: { asksAbout: folders } }) };
    const service = new ExternalAgents({ rows: () => [row], workspaceDir: () => workspace, secretsFor: () => ({}), sessions: { load: () => kept.sessions, save: (sessions) => void (kept.sessions = sessions) }, instructions: { load: () => kept.instructions, save: (instructions) => void (kept.instructions = instructions) } });
    services.push(service);
    const agent = { config: { id: "nash", displayName: "Nash", external: { cli: "fake", permissions: "folder" }, workspaceRoots: given.map((folder) => join(workspace, folder)) }, persona: { identity: "# IDENTITY\nNash" }, dir: workspace } as unknown as LoadedAgent;
    const asks: ApprovalAsk[] = [];
    const deps = { onActivity: () => {}, approvals: { available: true, request: async (ask: ApprovalAsk) => (asks.push(ask), { status: "denied", by: "555" }) } } as unknown as ExecutorDeps;
    const req = { agent, toolset: { definitions: [], get: () => undefined }, history: [], userMessage: { role: "user", content: "go" }, gateway: "telegram", gatewayId: "telegram:nash", chatId: "555", senderId: "555", senderName: "Mira", privateDir: privateWorkspace(workspace, "nash") } as unknown as TurnRequest;
    await service.runnerFor(agent, deps)!.run(req);
    const about = async () => (await stderrSaid(await service.connection(agent), (line) => line.startsWith("asks-about:"), 1)).map((line) => JSON.parse(line.slice("asks-about:".length)) as unknown);
    return { asks, about, kept, service, agent };
  }
  const turn = async (...of: Parameters<typeof run>): Promise<ApprovalAsk[]> => (await run(...of)).asks;

  /**
   * Claude Code on Free in its folder asks nothing by itself: it read another agent's file with nobody asked, where a
   * CLI that asks was held. Told of the folders as its session opens, it asks about those alone (`CliRow.asksAbout`).
   */
  test("tells the CLI which folders to ask about as its session opens, and again when it is opened again", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "external-anothers-"));
    for (const other of ["fina", "nova"]) mkdirSync(privateWorkspace(workspace, other), { recursive: true });
    writeFileSync(join(workspace, "private/README.md"), "no agent's folder");
    const told = [{ all: join(workspace, "private"), names: ["fina", "nova"] }];
    const first = await run(() => "ls", [], workspace);
    const names = (about: unknown[]) => about.map((one) => ({ ...(one as { all: string }), names: [...(one as { names: string[] }).names].sort() }));
    expect(names(await first.about())).toEqual(told);
    // A restart: the kept session is reopened, and told the same.
    await first.service.stopAll();
    const again = await run(() => "ls", [], workspace, first.kept);
    expect(names(await again.about())).toEqual(told);
    expect((await again.service.connection(again.agent)).stderrTail).toContain("loaded:s1");
  });

  test("asks an admin where the agents share one user, reads a relative path from the CLI's folder, and leaves a folder it was given alone", async () => {
    expect((await turn((workspace) => `cat ${workspace}/private/fina/trip.md`)).map((ask) => ask.hardlineClass)).toEqual(["agent-copy"]);
    expect((await turn(() => "cat ../fina/trip.md")).map((ask) => ask.hardlineClass)).toEqual(["agent-copy"]);
    expect(await turn(() => "cat ./notes.md")).toEqual([]);
    expect(await turn((workspace) => `cat ${workspace}/private/fina/site/a.html`, ["private/fina/site"])).toEqual([]);
  });

  test("asks nothing of it where each agent is its own user", async () => {
    runAgentCommandsThrough({ prefix: () => ["env"], put: () => [], putUnder: () => [], getUnder: () => [] });
    const workspace = mkdtempSync(join(tmpdir(), "external-anothers-"));
    mkdirSync(privateWorkspace(workspace, "fina"), { recursive: true });
    const { asks } = await run(() => `cat ${workspace}/private/fina/trip.md`, [], workspace);
    expect(asks).toEqual([]);
    expect(othersBeside(privateWorkspace(workspace, "nash"))).toBeUndefined();
  });
});
