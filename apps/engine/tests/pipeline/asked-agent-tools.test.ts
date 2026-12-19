/**
 * What an asked agent works with (`peerToolset`): its own tools less `ask_agent`, `notes` as the plan of its job alone,
 * and the one tool lent to its turn.
 */

import { expect, test } from "bun:test";
import type { Tool, ToolDefinition } from "@nouride/shared";
import { peerToolset } from "@/modules/pipeline/peer-toolset.ts";
import { createNotesTool } from "@/modules/tools/builtins/notes.ts";
import type { resolveToolset } from "@/modules/tools/registry.ts";

const tool = (name: string): Tool => ({ requiresApproval: false, definition: { name, description: `does ${name}`, parameters: { type: "object", properties: {} } }, execute: async () => ({ content: name, isError: false }) });

function owned(tools: Tool[]): ReturnType<typeof resolveToolset> {
  const held = new Map(tools.map((one) => [one.definition.name, one]));
  return { definitions: tools.map((one) => one.definition), get: (name: string) => held.get(name), gate: () => ({ action: "run", via: "ceiling" }), parallelSafe: () => true } as unknown as ReturnType<typeof resolveToolset>;
}

test("an asked agent holds `notes` for the plan of its job, no `ask_agent`, and `tell_asker`", () => {
  const asked = peerToolset(owned([tool("read"), createNotesTool(), tool("ask_agent")]), "nouva", tool("tell_asker"));
  expect(asked.definitions.map((definition: ToolDefinition) => definition.name)).toEqual(["read", "notes", "tell_asker"]);
  const notes = asked.definitions.find((definition: ToolDefinition) => definition.name === "notes")!;
  // The conversation's notes are the asking agent's: of the tool an asked one is sent the steps, and nothing to write a section with.
  expect(Object.keys((notes.parameters as { properties: object }).properties)).toEqual(["steps"]);
  expect(notes.description).not.toContain("work notes");
  expect(asked.get("notes")).toBeDefined();
  expect(asked.get("ask_agent")).toBeUndefined();
  expect(asked.get("tell_asker")).toBeDefined();
});
