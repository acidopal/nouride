/**
 * The runtime block's "Tools available" line names the tools as the model is sent them. It named every tool held,
 * those behind `use_tool` among them (an MCP server's, `schedule`, `delegate`), and a model called one of those by its
 * own name with no arguments, which was refused as no tool.
 */

import { describe, expect, test } from "bun:test";
import type { ToolDefinition } from "@nouride/shared";
import { renderRuntime } from "@/modules/llm/prompt/sections.ts";
import type { PromptContext } from "@/modules/llm/prompt/types.ts";
import { fakeAgent } from "../helpers.ts";

const tool = (name: string, origin?: ToolDefinition["origin"]): ToolDefinition => ({ name, description: `${name} does it.`, parameters: { type: "object" }, ...(origin ? { origin } : {}) });
const HELD = [
  ...["read", "exec", "edit", "memory_write", "schedule", "delegate", "persona"].map((name) => tool(name)),
  ...["search", "fetch"].map((name) => tool(`docs__${name}`, { server: "docs", tool: name, core: false })),
];

const line = (compact: boolean) => {
  const ctx = { agent: fakeAgent(), tools: HELD, harness: { approvalRequired: [], approvalAvailable: true, maxToolIterations: 25, maxTurnDurationMs: 300_000, commands: [], truncates: true, compact }, gateway: "telegram", chatId: "c1", chatType: "dm", sessionId: "s1", model: "m", now: new Date("2026-08-11T00:00:00Z"), timezone: "UTC" } as unknown as PromptContext;
  return renderRuntime(ctx).split("\n").find((one) => one.startsWith("Tools available:"))!;
};

describe("the tools the runtime block names", () => {
  test("a tool behind `use_tool` is not named on its own; `use_tool` is", () => {
    const names = line(false).replace("Tools available: ", "").split(", ");
    expect(names).toContain("use_tool");
    for (const behind of ["schedule", "delegate", "persona", "docs__search", "docs__fetch"]) expect(names, behind).not.toContain(behind);
    expect(names).toEqual(expect.arrayContaining(["read", "exec", "edit", "memory_write"]));
  });

  test("on a small window, what the compact profile sends", () => {
    const names = line(true).replace("Tools available: ", "").split(", ");
    expect(names).toEqual(expect.arrayContaining(["read", "exec", "edit", "use_tool"]));
    expect(names).not.toContain("memory_write");
  });
});
