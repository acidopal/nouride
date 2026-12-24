/**
 * `agent_search`: how an agent finds one of the others its prompt does not name. A prompt names a dozen agents at most,
 * or the ones of its room, and says how many there are; the rest were listed by id alone, then not at all, and an agent
 * asked for one of them said there was no such agent.
 *
 * By words of a name, an id or what an agent is for; one agent a line, the orchestrator first and the rest A to Z, with
 * what each is doing now and the id `ask_agent` takes. It comes with `ask_agent`, is sent behind `use_tool`, and is
 * lent to an agent on a coding CLI.
 */

import { describe, expect, test } from "bun:test";
import { BUILTIN_TOOLS } from "@nouride/persona";
import type { ToolContext, ToolDefinition } from "@nouride/shared";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { lends } from "@/modules/external-agents/lent-tools.ts";
import { agentsFound, createAgentSearchTool, SEARCH_LINES, type AgentSearchOptions } from "@/modules/tools/builtins/agent-search.ts";
import { asCalled, foldDefinitions, openFolded, unfoldCall } from "@/modules/tools/fold.ts";
import { createBuiltinTools, resolveToolset } from "@/modules/tools/registry.ts";
import { fakeAgent } from "../helpers.ts";

const ABOUT: Record<string, string> = {
  nouva: "Nouva. Leads the work and plans it",
  nox: "Nox. Tests what ships and reviews security",
  nero: "Nero. Runs the infrastructure: servers, DNS and deploys",
  nexa: "Nexa. Writes the marketing copy and designs",
  writer: "Lyra. Writes and edits long documents",
};
/** As the daemon lists them: the orchestrator, then the rest A to Z by name (`writer` is Lyra). */
const ORDER = ["nouva", "writer", "nero", "nexa", "nix", "nox"];
const ctx = { agentId: "nix", sessionId: "s", chatId: "c" } as ToolContext;
const options = (over: Partial<AgentSearchOptions> = {}): AgentSearchOptions => ({
  peers: (caller) => ORDER.filter((id) => id !== caller),
  about: (ids) => Object.fromEntries(ids.flatMap((id) => (ABOUT[id] ? [[id, ABOUT[id]]] : []))),
  status: (id) => (id === "nero" ? "working (in 1 chat)" : "idle"),
  ...over,
});
const ask = async (query?: string, over: Partial<AgentSearchOptions> = {}) => (await createAgentSearchTool(options(over)).execute(query === undefined ? {} : { query }, ctx)).content;
const ids = (answer: string) => answer.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2, line.indexOf(":")));

describe("which agents a query finds", () => {
  const others = ORDER.filter((id) => id !== "nix");
  test("by a word of its name, of its id, or of what it is for, whatever the case", () => {
    expect(agentsFound("lyra", others, ABOUT)).toEqual(["writer"]);
    expect(agentsFound("NOX", others, ABOUT)).toEqual(["nox"]);
    expect(agentsFound("documents", others, ABOUT)).toEqual(["writer"]);
    expect(agentsFound("infra", others, ABOUT)).toEqual(["nero"]);
    // The one whose id it is, and the one whose line says "Writes": either may be the writer that was meant.
    expect(agentsFound("writer", others, ABOUT)).toEqual(["writer", "nexa"]);
  });

  test("every word of it where some agent holds them all; any of them where none does; in the order given", () => {
    expect(agentsFound("writes documents", others, ABOUT)).toEqual(["writer"]);
    // No agent both deploys and writes marketing: each that does one, in the order given.
    expect(agentsFound("marketing deploys", others, ABOUT)).toEqual(["nero", "nexa"]);
    expect(agentsFound("writes", others, ABOUT)).toEqual(["writer", "nexa"]);
  });

  test("all of them for no word at all, and none for a word nobody holds", () => {
    expect(agentsFound("", others, ABOUT)).toEqual(others);
    expect(agentsFound(" , ", others, ABOUT)).toEqual(others);
    expect(agentsFound("accounting", others, ABOUT)).toEqual([]);
  });
});

describe("a word in another form than the agent's own line has it", () => {
  const TEAM: Record<string, string> = {
    nash: "Nash. Financial Strategist & Markets Analyst",
    kit: "Kit. Writes code and fixes a bug",
    ops: "Otto. Infra and deploys",
    law: "Lexa. Legal counsel",
    old: "Olga. Keeps the legacy systems",
    trip: "Petra. Plans trips",
    boss: "Mona. Manages the house",
  };
  const found = (query: string) => agentsFound(query, Object.keys(TEAM), TEAM);

  test("a role is found by the word a person has for it", () => {
    expect(found("finance")).toEqual(["nash"]);
    const asked = ["finances", "strategy", "analysis", "analytics", "coding", "coder", "writer", "bugs", "infrastructure", "planning", "management", "manager"];
    expect(Object.fromEntries(asked.map((word) => [word, found(word)]))).toEqual({
      finances: ["nash"], strategy: ["nash"], analysis: ["nash"], analytics: ["nash"],
      coding: ["kit"], coder: ["kit"], writer: ["kit"], bugs: ["kit"],
      infrastructure: ["ops"], planning: ["trip"], management: ["boss"], manager: ["boss"],
    });
  });

  test("words that only begin alike are not forms of one: a lawyer is not found by legacy, nor by contact a contract", () => {
    expect([found("legal"), found("legacy")]).toEqual([["law"], ["old"]]);
    const one = (word: string, line: string) => agentsFound(word, ["a"], { a: line }).length;
    for (const [word, line] of [["contact", "contract"], ["general", "generates"], ["support", "supposes"], ["word", "worst"], ["care", "card"], ["finance", "final"], ["home", "hope"], ["server", "service"]] as const) {
      expect([word, line, one(word, line)]).toEqual([word, line, 0]);
    }
  });

  test("each word of a query in its own form, and the agent that holds them all before one that holds one", () => {
    expect(found("financial markets")).toEqual(["nash"]);
    expect(found("coding bugs")).toEqual(["kit"]);
    expect(found("finance coding")).toEqual(["nash", "kit"]);
  });
});

describe("what the tool answers", () => {
  test("one agent a line: its id, its name and what it is for, what it is doing now, and how to ask it", async () => {
    expect(await ask("infrastructure")).toBe(
      [
        '1 of 5 other agents for "infrastructure", each by its id, its name, what it is for and, in brackets, what it is doing now:',
        "- nero: Nero. Runs the infrastructure: servers, DNS and deploys [working (in 1 chat)]",
        "Ask one with `ask_agent` by its id.",
      ].join("\n"),
    );
  });

  test("with no query every other agent, in the order given, and never the one that asked", async () => {
    const all = await ask();
    expect(ids(all)).toEqual(["nouva", "writer", "nero", "nexa", "nox"]);
    expect(all.split("\n")[0]).toBe("5 of 5 other agents, each by its id, its name, what it is for and, in brackets, what it is doing now:");
    expect(all).toContain("- writer: Lyra. Writes and edits long documents [idle]");
  });

  test("an agent whose pack says nothing is listed by its id; with no status known none is said", async () => {
    expect(await ask("nix", { peers: () => ["nix", "nero"], about: () => ({}), status: undefined })).toContain("- nix: nix\n");
  });

  test("at most twenty lines, and how many it left out", async () => {
    const many = Array.from({ length: 29 }, (_, at) => `agent-${String(at).padStart(2, "0")}`);
    const answer = await ask(undefined, { peers: () => many, about: () => ({}) });
    expect(ids(answer)).toEqual(many.slice(0, SEARCH_LINES));
    expect(answer).toContain("9 more are not listed: narrow the query.");
    expect(SEARCH_LINES).toBe(20);
  });

  test("nobody found is said, and the others are listed to be read: the word may be right and in another language than their lines", async () => {
    const answer = await ask("keuangan");
    expect(answer.split("\n")[0]).toBe('No agent\'s id, name or purpose holds "keuangan". The others are, each by its id, its name, what it is for and, in brackets, what it is doing now:');
    expect(ids(answer)).toEqual(["nouva", "writer", "nero", "nexa", "nox"]);
    expect(answer.split("\n").at(-1)).toBe("Ask one with `ask_agent` by its id.");
    const many = Array.from({ length: 29 }, (_, at) => `agent-${String(at).padStart(2, "0")}`);
    const long = await ask("keuangan", { peers: () => many, about: () => ({}) });
    expect(ids(long)).toEqual(many.slice(0, SEARCH_LINES));
    expect(long).toContain("9 more are not listed: search again in other words, or another language.");
  });

  test("nobody else on the daemon is said as that", async () => {
    expect(await ask("nero", { peers: () => [] })).toBe("There is no other agent on this daemon to find.");
  });

  test("nobody is asked before it runs, and two of it may run at once: it reads and changes nothing", () => {
    const tool = createAgentSearchTool(options());
    expect([tool.requiresApproval, tool.parallelSafe]).toEqual([false, true]);
  });
});

describe("who holds it", () => {
  const run = (async () => ({ content: "" })) as never;
  const registry = createBuiltinTools({ security: DEFAULT_CONFIG.security, askAgent: { run, peers: () => ["nero"] } });
  const held = (enabled: string[], peers: unknown[] = [{ id: "nero", name: "Nero" }]) => {
    const agent = fakeAgent({ config: { ...fakeAgent().config, tools: { enabled, approvalRequired: [], blocked: [] } } as never });
    return resolveToolset(agent, registry, DEFAULT_CONFIG.security, { peerAgents: () => peers } as never).definitions.map((definition) => definition.name);
  };

  test("it is one of the built-in tools, built wherever `ask_agent` is", () => {
    expect(BUILTIN_TOOLS).toContain("agent_search");
    expect([registry.has("ask_agent"), registry.has("agent_search")]).toEqual([true, true]);
    expect(createBuiltinTools({ security: DEFAULT_CONFIG.security }).has("agent_search")).toBe(false);
  });

  test("it comes with `ask_agent`: a list written before it existed names the one and holds both", () => {
    expect(held(["read", "ask_agent"])).toEqual(expect.arrayContaining(["ask_agent", "agent_search"]));
  });

  test("named on its own it is held without `ask_agent`; named by neither, it is not held", () => {
    const alone = held(["read", "agent_search"]);
    expect([alone.includes("agent_search"), alone.includes("ask_agent")]).toEqual([true, false]);
    expect(held(["read", "exec"])).not.toContain("agent_search");
  });

  test("with no other agent to reach neither is held: there is nobody to find", () => {
    expect(held(["read", "ask_agent", "agent_search"], []).filter((name) => name.includes("agent"))).toEqual([]);
  });
});

describe("how it is sent", () => {
  const def = (name: string, description: string): ToolDefinition => ({ name, description, parameters: { type: "object", properties: {} } });
  const search = createAgentSearchTool(options()).definition;
  const HELD = [def("read", "Read a file."), def("ask_agent", "Hand work to another agent."), search, def("schedule", "Run something later. More words.")];

  test("to a model, behind `use_tool` with the other tools needed less often: one line of what it does", () => {
    const sent = foldDefinitions(HELD);
    expect(sent.map((one) => one.name)).toEqual(["ask_agent", "read", "use_tool"]);
    const entry = sent.find((one) => one.name === "use_tool")!;
    expect(entry.description.split("\n")).toContain("- agent_search: Find another agent on this daemon by its name, its id or what it is for.");
    expect((entry.parameters as { properties: { tool: { enum: string[] } } }).properties.tool.enum).toEqual(["schedule", "agent_search"]);
    // A sentence that names it names it as the model can call it.
    expect(asCalled("agent_search", HELD)).toBe("use_tool` with tool `agent_search");
  });

  test("opened by its name it says what it takes, and called with them it is the tool's own call", () => {
    const opened = openFolded({ id: "c1", name: "use_tool", arguments: { tool: "agent_search" } }, HELD)!;
    expect([opened.isError, opened.content.includes("Find another agent on this daemon"), opened.content.includes('"query"')]).toEqual([false, true, true]);
    expect(unfoldCall({ id: "c2", name: "use_tool", arguments: { tool: "agent_search", args: { query: "infra" } } }, HELD)).toEqual({ id: "c2", name: "agent_search", arguments: { query: "infra" } });
  });

  test("to a coding CLI it is lent, behind `use_tool` for one that is listed its lent tools folded", () => {
    expect(lends("agent_search")).toBe(true);
    const lent = foldDefinitions(HELD, "lent");
    expect(lent.map((one) => one.name)).toEqual(["ask_agent", "use_tool"]);
    expect(lent.find((one) => one.name === "use_tool")!.description).toContain("- agent_search: Find another agent on this daemon");
  });
});
