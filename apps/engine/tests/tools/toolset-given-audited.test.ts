/**
 * The tools a turn is given by the daemon's own parts (`mission`, `work`, `schedule`, `persona`, `skill_root`,
 * `folder`) are built outside the registry, so the registry's audit wrapper never met them: a box's audit log held
 * thousands of tool calls and not one of these. Each call of one is recorded as the registry's are.
 */

import { describe, expect, test } from "bun:test";
import type { Tool } from "@nouride/shared";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { createBuiltinTools, resolveToolset } from "@/modules/tools/registry.ts";
import { fakeAgent } from "../helpers.ts";

const GIVEN = ["mission", "work", "schedule", "persona", "skill_root"];
const given = (name: string) => ({ definition: { name, description: name, parameters: { type: "object", properties: {} } }, execute: async () => ({ content: `${name} done` }) }) as unknown as Tool;
const registry = createBuiltinTools({ security: DEFAULT_CONFIG.security });

function turnWith(audit: { record: (entry: Record<string, unknown>) => void } | undefined) {
  const deps = { missionTool: given("mission"), workTool: given("work"), scheduleTool: given("schedule"), personaTool: given("persona"), skillRootTool: given("skill_root"), folderTool: given("folder"), ...(audit ? { audit } : {}) };
  const agent = fakeAgent({ config: { ...fakeAgent().config, tools: { enabled: ["read", ...GIVEN], approvalRequired: [], blocked: [] } } as never });
  return resolveToolset(agent, registry, DEFAULT_CONFIG.security, deps as never);
}

const ctx = { agentId: "nix", senderId: "u1", gatewayId: "telegram", chatId: "c1", turnId: "t1", callId: "call1" } as never;

describe("a tool the turn gives, in the audit log", () => {
  test("each call is a tool_exec row naming the tool, the agent and the turn", async () => {
    const rows: Record<string, unknown>[] = [];
    const toolset = turnWith({ record: (entry) => void rows.push(entry) });
    for (const name of [...GIVEN, "folder"]) {
      const result = await toolset.get(name)!.execute({ action: "list" }, ctx);
      expect(result.content, name).toBe(`${name} done`);
    }
    expect(rows.map((row) => [row.action, (row.details as { tool: string }).tool, row.agentId, row.turnId])).toEqual(
      [...GIVEN, "folder"].map((name) => ["tool_exec", name, "nix", "t1"]),
    );
    expect((rows[1]!.details as { args: unknown }).args).toEqual({ action: "list" });
  });

  test("a daemon that keeps no audit log hands the tool as it was built", () => {
    const toolset = turnWith(undefined);
    for (const name of GIVEN) expect(toolset.get(name)!.definition.name).toBe(name);
  });
});
