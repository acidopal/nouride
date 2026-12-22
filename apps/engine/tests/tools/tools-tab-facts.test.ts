/**
 * What the Tools tab says under a switch is what a toolset does.
 *
 * The tab once read its lines from a list of its own. "Off, no mission can be started for this agent." sat under a
 * ticked `mission`, and four switches did nothing while another was on (`secret_save` with `exec`, the two skill
 * tools with `skill_write`, `ask_choice` with `send`), with nothing saying so: an admin turned one off and the agent
 * went on using the tool. Each thing the tab says now is held here against the toolset an agent is really given: a
 * tool that comes with another, one an agent on a coding CLI always holds, and what turning a switch off also ends.
 */

import { describe, expect, test } from "bun:test";
import { BUILTIN_TOOLS } from "@nouride/persona";
import type { Tool } from "@nouride/shared";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { missionOffFor } from "@/modules/missions/start.ts";
import { tagsNobody } from "@/modules/pipeline/open-door.ts";
import { TOOL_ALSO_ENDS, TOOL_LINES } from "@/modules/setup/tool-lines.ts";
import { CLI_HELD_TOOLS, comesWith, IMPLIED_TOOLS } from "@/modules/tools/comes-with.ts";
import { createBuiltinTools, resolveToolset } from "@/modules/tools/registry.ts";
import { fakeAgent } from "../helpers.ts";

/** Every optional part present, so every tool a switch names is built. Their values are never called. */
const stub = new Proxy({}, { get: () => () => ({}) });
const registry = createBuiltinTools({
  security: DEFAULT_CONFIG.security,
  startJob: (() => ({})) as never,
  memory: stub as never,
  sendFile: stub as never,
  sendMessage: stub as never,
  askChoice: stub as never,
  attachmentRead: stub as never,
  people: stub as never,
  runSubagent: stub as never,
  askAgent: stub as never,
  harness: stub as never,
  reflection: stub as never,
  skillHub: stub as never,
  heldSecrets: stub as never,
  secretKeeping: stub as never,
  notes: stub as never,
});
const missionTool = { definition: { name: "mission", description: "", parameters: { type: "object", properties: {} } }, execute: async () => ({ content: "", isError: false }) } as unknown as Tool;

const agentWith = (enabled: string[], cli = false) =>
  fakeAgent({ config: { ...fakeAgent().config, tools: { enabled, approvalRequired: [], blocked: [] }, ...(cli ? { external: { cli: "claude-code", profile: "default" } } : {}) } as never });
/** The tools an agent with this list is given, another agent being there to ask. */
const held = (enabled: string[], more: { cli?: boolean; ownMission?: boolean } = {}): string[] =>
  resolveToolset(agentWith(enabled, more.cli), registry, DEFAULT_CONFIG.security, { peerAgents: () => [{ id: "nox", name: "Nox" }], missionTool, ...(more.ownMission ? { ownMission: true } : {}) } as never).definitions.map((definition) => definition.name);

describe("a tool that comes with another", () => {
  const pairs = Object.entries(comesWith());

  test("is every tool the toolset's own table brings, each to the one that brings it", () => {
    expect(Object.fromEntries(pairs)).toEqual({ skill_search: "skill_write", skill_install: "skill_write", secret_save: "exec", ask_choice: "send", agent_search: "ask_agent" });
    expect(pairs.length).toBe(Object.values(IMPLIED_TOOLS).flat().length);
  });

  test("is held while the other is on, whatever its own switch says: the tab draws it ticked and locked", () => {
    for (const [tool, by] of pairs) {
      expect(registry.has(tool) && registry.has(by), `${tool} and ${by} are built`).toBe(true);
      expect(held([by]), `${tool} with ${by}`).toContain(tool);
    }
  });

  test("is its own switch once the other is off: held where its name is on the list, and not where it is not", () => {
    for (const [tool, by] of pairs) {
      expect(held([tool]), `${tool} alone`).toContain(tool);
      expect(held([tool]), `${by} is not brought back by ${tool}`).not.toContain(by);
      expect(held(["read"]), `${tool} with neither`).not.toContain(tool);
    }
  });
});

describe("an agent on a coding CLI", () => {
  test("holds its tools whatever its list names, and no other agent does", () => {
    expect(CLI_HELD_TOOLS).toEqual(["secret_save"]);
    for (const tool of CLI_HELD_TOOLS) {
      expect(held([], { cli: true }), `${tool} on a CLI`).toContain(tool);
      expect(held(["read"], { cli: true }), `${tool} on a CLI with another tool`).toContain(tool);
      expect(held([]), `${tool} on a model`).not.toContain(tool);
    }
    // And nothing else comes to it that way: a tool another brings still needs that other.
    expect(held([], { cli: true }).filter((name) => name !== "folder")).toEqual([...CLI_HELD_TOOLS]);
  });
});

describe("what turning a switch off also ends", () => {
  test("only the two switches that end more than their tool say so, and each says it as what turning it off does", () => {
    expect(Object.keys(TOOL_ALSO_ENDS)).toEqual(["ask_agent", "mission"]);
    for (const line of Object.values(TOOL_ALSO_ENDS)) expect(line).toStartWith("Turning it off also ");
  });

  test("`ask_agent` off: the agent hands nothing over by a tag in a group either", () => {
    expect(TOOL_ALSO_ENDS.ask_agent).toBe("Turning it off also stops this agent handing work to another agent by tagging it in a group.");
    expect(tagsNobody(agentWith(["read"]))).toBe(true);
    expect(tagsNobody(agentWith(["read", "ask_agent"]))).toBe(false);
  });

  test("`mission` off: none can be started for the agent, and a mission that is running keeps its own", () => {
    expect(TOOL_ALSO_ENDS.mission).toBe("Turning it off also means no mission can be started for this agent. A mission that is running keeps its own.");
    expect(missionOffFor(agentWith(["read"]))).toBe("Nouva");
    expect(missionOffFor(agentWith(["read", "mission"]))).toBeNull();
    expect(held(["read"])).not.toContain("mission");
    expect(held(["read"], { ownMission: true })).toContain("mission");
  });
});

describe("the line under each switch", () => {
  test("every tool a list can name has one, and no line is for a tool there is not", () => {
    expect(BUILTIN_TOOLS.filter((name) => !TOOL_LINES[name])).toEqual([]);
    expect(Object.keys(TOOL_LINES).filter((name) => !BUILTIN_TOOLS.includes(name))).toEqual([]);
  });

  test("says what the tool does, never whether it is on, in one short sentence of everyday words", () => {
    for (const [tool, line] of Object.entries(TOOL_LINES)) {
      expect(line, tool).toMatch(/^[A-Z][^.]*\.$/);
      expect(line.length, tool).toBeLessThanOrEqual(90);
      // A state, or the words of the lines this replaced.
      expect(line, tool).not.toMatch(/^(Off|On)\b|\b(is|are) (on|off)\b|Comes with|always holds|turned (on|off)/i);
      // Nothing a person would have to look up: no command, flag, file or setting.
      expect(line, tool).not.toMatch(/`|--|\.md\b|\.toml\b|\[|\/|_/);
      expect(line, tool).not.toContain("—");
    }
  });
});
