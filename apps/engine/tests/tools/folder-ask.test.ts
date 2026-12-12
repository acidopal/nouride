/**
 * An agent asks for a folder outside its own (`tools/folder-ask.ts`, `folder`): its file tools refused at one raise the
 * question themselves, and `folder` asks for what its commands or its coding CLI's own tools were refused at. One
 * question for the folder, never file by file, at every level and of an admin; a yes gives it and the call goes on; a no
 * is not asked again in the conversation; a path no folder can be asked for is refused with why, nobody asked. Through
 * the executor's own caller, a real registry and file writer, and a stand-in root helper.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentRegistry } from "@nouride/persona";
import { skipsApproval } from "@nouride/policy";
import type { GlobalConfig, ToolCall } from "@nouride/shared";
import { lends } from "@/modules/external-agents/lent-tools.ts";
import { foldersLine } from "@/modules/external-agents/instruction.ts";
import { ToolCaller } from "@/modules/llm/executor/tool-caller.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { FOLDER_ASK } from "@/modules/llm/prompt/harness-limits.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { FileService } from "@/modules/setup/files.ts";
import { Folders, type FolderHelper } from "@/modules/setup/folders.ts";
import { adminOnly } from "@/modules/tools/approval-answerers.ts";
import type { ApprovalAsk } from "@/modules/tools/approval.ts";
import { createFolderAsks } from "@/modules/tools/folder-ask.ts";
import { createFolderTool } from "@/modules/tools/builtins/folder.ts";
import { execHint } from "@/modules/tools/builtins/exec-hints.ts";
import { createBuiltinTools, resolveToolset } from "@/modules/tools/registry.ts";
import { fakeAgent, tempDir } from "../helpers.ts";

const PACK = '[llm]\nprovider = "test"\n[tools]\nenabled = ["read", "write", "edit"]\n';

let root = "";
let project = "";
let workspace = "";
let registry: AgentRegistry;
let denials: string[] = [];
let granted: string[] = [];
let looked: { folder: string; has: "r" | "rw" | null } | { refused: string };

const helper: FolderHelper = {
  grant: async (agentId, path, readOnly) => {
    granted.push(`${agentId} ${path}${readOnly ? " read" : ""}`);
    return { how: "given", folder: path, replaced: [] };
  },
  revoke: async () => ({ how: "revoked" }),
  look: () => ("refused" in looked ? { how: "refused", why: looked.refused } : { how: "folder", ...looked }),
  reaches: async () => true,
};

beforeEach(async () => {
  root = tempDir("folder-ask");
  const agents = join(root, "agents");
  mkdirSync(join(agents, "nix"), { recursive: true });
  writeFileSync(join(agents, "nix", "IDENTITY.md"), "# IDENTITY\n- Name: Nix\n");
  writeFileSync(join(agents, "nix", "config.toml"), PACK);
  project = join(root, "people", "peb", "projects");
  mkdirSync(project, { recursive: true });
  workspace = join(root, "install", ".nouride", "workspace", "shared");
  mkdirSync(workspace, { recursive: true });
  registry = await AgentRegistry.create({ agentsDir: agents, llmDefaults: { provider: "test", model: "m", maxTokens: 1000, temperature: 0.5 }, knownProviders: ["test"] });
  denials = [];
  granted = [];
  looked = { folder: project, has: null };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function parts() {
  const files = new FileService({ agentsDir: join(root, "agents"), configPath: join(root, "config.toml"), registry, config: {} as GlobalConfig, audit: { record: () => {} } as never });
  const folders = new Folders({ registry, files, host: { kind: "users", helper }, places: { nouride: join(root, "install", ".nouride"), workspaceDir: join(root, "install", ".nouride", "workspace") } });
  const asks = createFolderAsks({ folders, denied: () => denials });
  return { asks, folderTool: createFolderTool(asks) };
}

/** One call through the executor's caller, with the toolset an agent is resolved to, answered as `answer` says. */
async function call(name: string, args: Record<string, unknown>, answer: "approved" | "denied" = "approved") {
  const { asks, folderTool } = parts();
  const agent = registry.get("nix")!;
  const toolset = resolveToolset(agent, createBuiltinTools({ security: DEFAULT_CONFIG.security }), DEFAULT_CONFIG.security, { folderTool, folderAsks: asks });
  const asked: ApprovalAsk[] = [];
  const approvals = {
    available: true,
    request: async (ask: ApprovalAsk) => {
      asked.push(ask);
      if (answer === "denied") denials.push(ask.reason);
      return answer === "approved" ? { status: "approved", id: "apr_1", by: "gading", decision: "allow-once" } : { status: "denied" };
    },
    previewOf: () => null,
  };
  const caller = new ToolCaller({ approvalLevel: () => "trusted", approvals } as unknown as ExecutorDeps);
  const req = {
    toolset,
    agent,
    sessionId: "ses_1",
    chatId: "555",
    gateway: "telegram",
    gatewayId: "telegram:nix",
    senderId: "555",
    chatType: "dm",
    workspaceDir: workspace,
    workspaceRoots: [workspace],
    ownFolders: [workspace],
  } as unknown as TurnRequest;
  const toolCall: ToolCall = { id: "c1", name, arguments: args };
  return { result: await caller.run(req, toolCall, 8_000), asked };
}

const pack = () => readFileSync(join(root, "agents", "nix", "config.toml"), "utf8");

describe("a file tool refused at a folder outside the agent's own asks for it itself", () => {
  test("one question for the folder, at every level and of an admin; allowed, it is given and the write goes on", async () => {
    const { result, asked } = await call("write", { path: join(project, "notes.md"), content: "meeting notes\n" });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ tool: "write", grantable: false, hardlineClass: "folder", reason: `Nix asks to read and write ${project}.` });
    expect(skipsApproval("trusted", "folder")).toBe(false);
    expect(adminOnly({ hardlineClass: "folder" })).toBe(true);
    expect(granted).toEqual([`nix ${project}`]);
    expect(result.isError).toBe(false);
    expect(result.content.startsWith(`Nix can read and write ${project}.`)).toBe(true);
    expect(readFileSync(join(project, "notes.md"), "utf8")).toBe("meeting notes\n");
    expect(pack()).toContain(`roots = ["${project}"]`);
  });

  test("a read asks to read, and is given to read only", async () => {
    writeFileSync(join(project, "a.txt"), "hello\n");
    const { result, asked } = await call("read", { path: join(project, "a.txt") });
    expect(asked[0]?.reason).toBe(`Nix asks to read ${project}.`);
    expect(granted).toEqual([`nix ${project} read`]);
    expect(result.content).toContain("hello");
    expect(pack()).toContain(`read_only_roots = ["${project}"]`);
  });

  test("denied: nothing given or written, and the same folder is not asked again in the conversation", async () => {
    const first = await call("write", { path: join(project, "notes.md"), content: "x" }, "denied");
    expect(first.result.content).toContain("A human denied this call");
    const again = await call("write", { path: join(project, "other.md"), content: "y" });
    expect(again.asked).toEqual([]);
    expect(again.result.content).toBe(`${join(project, "other.md")} is outside your folders. A person said no to ${project} earlier in this conversation. Do without it, or ask them in words why it is needed.`);
    expect(granted).toEqual([]);
    expect(existsSync(join(project, "notes.md"))).toBe(false);
    expect(pack()).toBe(PACK);
  });

  test("a path no folder can be asked for is refused with why, nobody asked; a path in its own folders asks nothing", async () => {
    looked = { refused: "/home/peb is peb's whole home: name the folder inside it the agent needs." };
    const home = await call("write", { path: "/home/peb/todo.md", content: "x" });
    expect(home.asked).toEqual([]);
    expect(home.result.content).toBe("/home/peb/todo.md is outside your folders. /home/peb is peb's whole home: name the folder inside it the agent needs.");
    const own = await call("write", { path: join(workspace, "fine.md"), content: "ok" });
    expect(own.asked).toEqual([]);
    expect(own.result.isError).toBe(false);
  });
});

describe("`folder`, for what the file tools do not see", () => {
  test("asked of an admin, given, and the agent told to go on; a refusal comes before anyone is asked", async () => {
    const { result, asked } = await call("folder", { path: join(project, "app", "src"), access: "write" });
    expect(asked[0]).toMatchObject({ tool: "folder", grantable: false, hardlineClass: "folder", reason: `Nix asks to read and write ${project}.` });
    expect(result.content).toBe(`Nix can read and write ${project}. Go on with what you were doing there.`);
    looked = { refused: "/etc is the system's own: no agent is given it." };
    const refused = await call("folder", { path: "/etc", access: "read" });
    expect(refused.asked).toEqual([]);
    expect(refused.result.content).toContain("/etc is the system's own");
  });

  test("every agent that holds a file tool or exec has it, or a coding CLI's; one with neither does not; a CLI is lent it", () => {
    const { folderTool } = parts();
    const tools = createBuiltinTools({ security: DEFAULT_CONFIG.security });
    const names = (enabled: string[], external = false) =>
      resolveToolset(fakeAgent({ config: { ...fakeAgent().config, tools: { enabled, approvalRequired: [], blocked: [] }, ...(external ? { external: { cli: "claude-code", profile: "p" } } : {}) } }), tools, DEFAULT_CONFIG.security, { folderTool }).definitions.map((one) => one.name);
    expect(names(["read"])).toContain("folder");
    expect(names(["exec"])).toContain("folder");
    expect(names(["web_search"])).not.toContain("folder");
    expect(names([], true)).toContain("folder");
    expect(lends("folder")).toBe(true);
  });
});

describe("what the agent reads about it", () => {
  test("a command refused at a person's folder is pointed at `folder`, never at sudo; /usr keeps its own line", () => {
    expect(execHint("cat: /home/peb/projects/a.txt: Permission denied\n", 1)).toBe(
      "[hint] A folder outside your own is closed to you until a person lets you in: ask for it with `folder` (once, for the folder or its repository), then go on. Never tell a person to run sudo or change its permissions.",
    );
    expect(execHint("touch: cannot touch '/srv/data/x': Read-only file system\n", 1)).toContain("`folder`");
    expect(execHint("cp: cannot create regular file '/usr/local/bin/x': Permission denied\n", 1)).toContain("/usr is the system's");
  });

  test("the harness and a coding CLI's block say the ask in one line, and its folders", () => {
    expect(FOLDER_ASK).toContain("asked for with `folder`");
    expect(FOLDER_ASK).toContain("Never tell a person to run sudo, change its permissions or edit a file for it.");
    expect(foldersLine("/w/private/nix", ["/home/peb/projects"], ["/home/peb/photos"])).toBe(
      "Your folders: your own, /w/private/nix, and /home/peb/projects (read and write), /home/peb/photos (read only). A folder outside these you need is asked for with `folder` when your own tools are refused there: a person answers once, and you go on. Never tell a person to run sudo, change its permissions or edit a file for it.",
    );
  });
});
