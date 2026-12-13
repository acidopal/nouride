/**
 * A person's yes to an agent's `nouride secret give <name> --to <itself>` covers the first command handed that secret,
 * by the same agent in the same turn within ten minutes: right after the give, that command asked again as a
 * credential leaving, two questions for one wish. Once, and only where nothing else about the command would ask; and
 * only for a yes to that very question, read from the approval kept: any approval the call carried counted before.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecSecret, GateDecision, ToolContext } from "@nouride/shared";
import { childEnvFor } from "@/boot/child-env.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { createNourideCliTool } from "@/modules/tools/builtins/nouride-cli.ts";
import { closeAllSessions } from "@/modules/tools/builtins/sessions.ts";
import { noteGiven, takeGiven } from "@/modules/tools/given-once.ts";
import { createBuiltinTools } from "@/modules/tools/registry.ts";

const dir = mkdtempSync(join(tmpdir(), "nouride-given-once-"));
afterAll(() => {
  closeAllSessions();
  rmSync(dir, { recursive: true, force: true });
});

const VALUES: Record<string, string> = { sandbox_key: "sk-0123456789abcdef", other_key: "ok-0123456789abcdef", tidy_key: "tk-0123456789abcdef" };
const BINDINGS: ExecSecret[] = [
  { name: "sandbox_key", commands: ["curl"] },
  { name: "other_key", commands: ["wget"] },
  // A program whose command the fixed list may ask about itself: a force-push.
  { name: "tidy_key", commands: ["git"] },
];
const childEnv = childEnvFor({ credentialsDir: join(dir, ".credentials"), execSecrets: () => BINDINGS, resolve: (name) => VALUES[name] });
const tools = createBuiltinTools({ security: DEFAULT_CONFIG.security, web: {} as never, sessionStatus: (() => undefined) as never, memory: {} as never, childEnv });
const exec = tools.get("exec")!;

const at = (chatId = "c", agentId = "nouva", turnId = "turn_1") =>
  ({ agentId, sessionId: "s", chatId, turnId, gateway: "telegram", gatewayId: "telegram:nouva", senderId: "u", workspaceDir: dir, agentDir: dir, workspaceRoots: [dir], signal: new AbortController().signal }) as ToolContext;
const gate = (command: string, ctx = at()): GateDecision => exec.gate!({ command }, ctx);

describe("a give's yes covers its first run", () => {
  test("once, by the same agent in the same conversation, for a command handed that secret alone", () => {
    expect(gate("curl https://api.example/v1")).toMatchObject({ action: "ask", hardline: true, hardlineClass: "credential-out" });
    noteGiven(at(), "sandbox_key");
    // Another conversation, another agent, another secret's program: asked as before.
    expect(gate("curl https://api.example/v1", at("other chat"))).toMatchObject({ action: "ask" });
    expect(gate("curl https://api.example/v1", at("c", "nox"))).toMatchObject({ action: "ask" });
    expect(gate("wget https://api.example/v1")).toMatchObject({ action: "ask" });
    // Another turn of the same conversation: in a group, another person's message.
    expect(gate("curl https://api.example/v1", at("c", "nouva", "turn_2"))).toMatchObject({ action: "ask", hardline: true });
    // The first run it covers, then spent: the secret's question gone, the level's own first-run question left to it.
    expect(gate("curl https://api.example/v1")).not.toMatchObject({ hardline: true });
    expect(gate("curl https://api.example/v1")).toMatchObject({ action: "ask", hardlineClass: "credential-out" });
  });

  test("never past ten minutes, and never where the command would ask for something else", () => {
    noteGiven(at(), "sandbox_key", Date.now() - 11 * 60_000);
    expect(gate("curl https://api.example/v1")).toMatchObject({ action: "ask" });
    noteGiven(at(), "tidy_key");
    expect(gate("git push --force")).toMatchObject({ action: "ask", hardline: true, reason: "`git` force-pushes, which overwrites history for everyone who has it, and it is handed $TIDY_KEY" });
    // Not spent by the command it did not cover.
    expect(takeGiven(at(), ["tidy_key"])).toBe(true);
  });

  test("noted by the `nouride` tool only for a person's yes to that very give, kept as asked, and once the agent holds it", async () => {
    const binary = join(dir, "nouride");
    writeFileSync(binary, "#!/bin/sh\necho given\n");
    chmodSync(binary, 0o755);
    const argv = ["secret", "give", "sandbox_key", "--to", "nouva", "--only", "curl"];
    const asked = "nouva asks for `sandbox_key` in its commands: only curl gets it, as `$SANDBOX_KEY`, and its first run here is not asked again";
    const kept: Record<string, Record<string, unknown>> = {
      apr_yes: { agentId: "nouva", status: "approved", tool: "nouride", reason: asked, resolvedBy: "usr_gading" },
      apr_other: { agentId: "nouva", status: "approved", tool: "nouride", reason: "nouva asks to run something else", resolvedBy: "usr_gading" },
      apr_nox: { agentId: "nox", status: "approved", tool: "nouride", reason: asked, resolvedBy: "usr_gading" },
      apr_timeout: { agentId: "nouva", status: "approved", tool: "nouride", reason: asked, resolvedBy: "timeout" },
      apr_denied: { agentId: "nouva", status: "denied", tool: "nouride", reason: asked, resolvedBy: "usr_gading" },
    };
    let holders: string[] = [];
    const tool = createNourideCliTool({ exec, installDir: dir, command: binary, approval: (id) => (kept[id] ?? null) as never, secretHolders: () => holders });
    // Asked once: the gate spends a covering yes.
    const covered = (chat: string) => {
      const decided = gate("curl https://api.example/v1", at(chat));
      return !("hardline" in decided && decided.hardline === true);
    };
    // Run with nobody's yes (a level that answers it, a test's direct call): covers nothing.
    await tool.execute({ args: argv }, at("d"));
    expect(covered("d")).toBe(false);
    // A yes that is not to this question, not this agent's, not a person's, or a no: covers nothing.
    holders = ["nouva"];
    for (const id of ["apr_other", "apr_nox", "apr_timeout", "apr_denied", "apr_unknown"]) {
      await tool.execute({ args: argv }, { ...at(`e-${id}`), approved: { id } });
      expect({ id, covered: covered(`e-${id}`) }).toEqual({ id, covered: false });
    }
    // Given to another agent: covers nothing here.
    await tool.execute({ args: ["secret", "give", "sandbox_key", "--to", "nox", "--only", "curl"] }, { ...at("f"), approved: { id: "apr_yes" } });
    expect(covered("f")).toBe(false);
    // The person's yes, but the agent does not hold the secret after it (the give did not take): covers nothing.
    holders = [];
    await tool.execute({ args: argv }, { ...at("g"), approved: { id: "apr_yes" } });
    expect(covered("g")).toBe(false);
    holders = ["nouva"];
    await tool.execute({ args: argv }, { ...at("h"), approved: { id: "apr_yes" } });
    expect(covered("h")).toBe(true);
  });
});
