/**
 * A program that is not installed is answered with how to install it, by `exec` itself and only then.
 *
 * The steps were a line of the harness that every request of every agent with a shell carried. The wall they are for is
 * the error in front of the agent: `Executable not found in $PATH`, or the shell's own "command not found".
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tool, ToolCall, ToolContext } from "@nouride/shared";
import { createExecTool } from "@/modules/tools/builtins/exec.ts";
import { ToolCaller } from "@/modules/llm/executor/tool-caller.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { childEnvOf, fakeAgent } from "../helpers.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nouride-exec-missing-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const STEPS = "1. Into your own bin, with no root: STEPS-FOR-THIS-HOST 3. Report: the exact program.";

const exec = () =>
  createExecTool({
    timeoutMs: 20_000,
    maxOutputBytes: 1024 * 1024,
    blocked: [],
    policy: { mode: "full", ask: "off", askFallback: "deny", sensitivePaths: "ask", allowlist: [], blocked: [] },
    childEnv: childEnvOf({}),
  } as Parameters<typeof createExecTool>[0]);

const ctx = (installSteps?: () => string): ToolContext => ({
  agentId: "nouva",
  sessionId: "ses_1",
  chatId: "chat-1",
  gateway: "web",
  gatewayId: "web:dashboard",
  senderId: "dev",
  chatType: "dm",
  workspaceDir: dir,
  agentDir: dir,
  workspaceRoots: [dir],
  signal: new AbortController().signal,
  ...(installSteps ? { installSteps } : {}),
});

describe("exec's answer to a command that is not found", () => {
  test("carries the install steps, and says not to write a replacement", async () => {
    const result = await exec().execute({ command: "definitely-not-a-program-xyz --version" }, ctx(() => STEPS));
    expect(result.isError).toBe(true);
    expect(result.content).toContain("[hint] Not installed, and not a reason to improvise a replacement");
    expect(result.content).toContain(`Install what is missing, in this order: ${STEPS}`);
  });

  test("the shell's own report of it too, behind a status that was swallowed", async () => {
    const result = await exec().execute({ command: 'definitely-not-a-program-xyz; echo "EXIT:$?"' }, ctx(() => STEPS));
    expect(result.content).toContain(STEPS);
  });

  test("a command that was found carries no steps, and a failure that is not a missing program none either", async () => {
    const found = await exec().execute({ command: "echo here" }, ctx(() => STEPS));
    expect(found.content).not.toContain("STEPS-FOR-THIS-HOST");
    const failed = await exec().execute({ command: "ls /definitely/not/a/folder" }, ctx(() => STEPS));
    expect(failed.content).not.toContain("STEPS-FOR-THIS-HOST");
  });

  test("with no steps to give, a shorter line names the program for the operator", async () => {
    const result = await exec().execute({ command: "definitely-not-a-program-xyz" }, ctx());
    expect(result.content).toContain("name the exact program and the package that provides it");
    expect(result.content).not.toContain("in this order");
  });
});

describe("the executor hands exec the steps of this agent", () => {
  test("a call's context carries them, as the host and the approval level make them", async () => {
    let steps: (() => string) | undefined;
    const tool: Tool = {
      requiresApproval: false,
      definition: { name: "exec", description: "run", parameters: { type: "object", properties: {} } },
      async execute(_args, given) {
        steps = given.installSteps;
        return { content: "ran", isError: false };
      },
    };
    const toolset = { definitions: [tool.definition], get: () => tool, requiresApproval: () => false, parallelSafe: () => false, gate: () => ({ action: "allow" as const }), blockedPatterns: [] };
    const caller = new ToolCaller({ approvals: { canAsk: () => false }, approvalLevel: () => "trusted", binDir: join(dir, ".nouride", "bin") } as unknown as ExecutorDeps);
    const req = { toolset, agent: fakeAgent(), sessionId: "s", chatId: "c", gateway: "telegram", gatewayId: "telegram:main", senderId: "u", chatType: "dm" } as unknown as TurnRequest;
    await caller.run(req, { id: "c1", name: "exec", arguments: {} } as ToolCall, 4_000);
    expect(steps).toBeDefined();
    const text = steps!();
    expect(text).toContain(`1. Into your own bin, with no root`);
    expect(text).toContain(join(dir, ".nouride", "bin"));
    expect(text).toContain("3. Report: name the exact missing program");
  });
});
