/**
 * An MCP server's tools behind `use_tool`, and found there by words (`modules/tools/fold.ts`, `fold-words.ts`).
 *
 * Every tool an MCP server offers was sent whole with every request: the reference filesystem server's 18 are about
 * 20,000 characters. Each case is a way that could go wrong: a tool listed whole that was meant to be behind the entry,
 * an entry that grows with the server, a tool the model cannot find without its exact name, a call run under the entry's
 * name where a gate keys on the tool's, or a list that moves between two requests of one agent.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { sessionIdFor, type Tool, type ToolCall, type ToolDefinition } from "@nouride/shared";
import { asCalled, foldDefinitions, inFoldedWords, openFolded, unfoldCall } from "@/modules/tools/fold.ts";
import { envelope, FakeGateway } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";
import { filesystemServer, mcpDefinition, smallServer } from "./mcp-folded-fixture.ts";

const def = (name: string, description: string): ToolDefinition => ({ name, description, parameters: { type: "object", properties: {} } });
const READ = def("read", "Read a file.");
const EXEC = def("exec", "Run a command.");
const SCHEDULE = def("schedule", "Propose work that runs later. Takes a trigger.");
const PERSONA = def("persona", "Propose a change to your persona files.");
const names = (definitions: ToolDefinition[]) => definitions.map((definition) => definition.name);
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ id: "c1", name, arguments: args });
const entryOf = (definitions: ToolDefinition[], compact = false) => foldDefinitions(definitions, compact).find((definition) => definition.name === "use_tool")!;

const DOCS = [
  mcpDefinition("docs", "search_pages", false, "Search the pages of the workspace for words. Returns titles."),
  mcpDefinition("docs", "create_page", false, "Create a page under a parent. Takes a title and a body."),
  mcpDefinition("docs", "fetch_page", false, "Fetch one page by its id and return its text."),
  mcpDefinition("docs", "list_comments", false, "List the comments on a page, newest first. Pages with many comments are cut."),
];

describe("where a server's tools are", () => {
  test("behind `use_tool` by default, for an agent with no other tool behind it too", () => {
    expect(names(foldDefinitions([READ, ...DOCS]))).toEqual(["read", "use_tool"]);
    expect(names(foldDefinitions([READ, ...DOCS], true))).toEqual(["read", "use_tool"]);
  });

  test("a server marked core is sent whole, as it was, and what is sent says nothing of where a tool came from", () => {
    const core = smallServer("docs", 3, true);
    const sent = foldDefinitions([READ, ...core]);
    expect(names(sent)).toEqual(["read", "docs__tool_0", "docs__tool_1", "docs__tool_2"]);
    expect(sent.some((definition) => "origin" in definition)).toBe(false);
    expect(JSON.stringify(sent.find((definition) => definition.name === "docs__tool_1"))).toBe(JSON.stringify({ ...core[1]!, origin: undefined }));
  });

  test("the tools of `core_tools` whole, the rest of that server behind the entry", () => {
    const mixed = [mcpDefinition("docs", "search_pages", true), mcpDefinition("docs", "create_page", false), mcpDefinition("docs", "fetch_page", false)];
    const sent = foldDefinitions([READ, ...mixed]);
    expect(names(sent)).toEqual(["docs__search_pages", "read", "use_tool"]);
    expect(sent.some((definition) => "origin" in definition)).toBe(false);
    expect(entryOf([READ, ...mixed]).description).toContain("- docs: 2 tools, found by words");
  });

  test("on a small window every MCP tool is behind the entry, a core one too", () => {
    const sent = foldDefinitions([READ, EXEC, SCHEDULE, ...smallServer("docs", 3, true)], true);
    expect(names(sent)).toEqual(["exec", "read", "use_tool"]);
    expect(entryOf([READ, EXEC, SCHEDULE, ...smallServer("docs", 3, true)], true).description).toContain("- schedule:");
  });

  test("a tool lent to a coding CLI keeps what it does: no MCP tool is read from where it came from there", () => {
    const lent = [def("memory_write", "Keep a fact."), def("nouride", "The CLI."), def("schedule", "Later."), def("persona", "Files.")];
    const withOrigin = [...lent, mcpDefinition("docs", "fetch_page", false), mcpDefinition("docs", "create_page", false)];
    const plain = withOrigin.map(({ origin: _origin, ...rest }) => rest);
    expect(JSON.stringify(foldDefinitions(withOrigin, "lent"))).toBe(JSON.stringify(foldDefinitions(plain, "lent")));
  });

  test("an agent with no MCP server is sent what it was: the same list when nothing folds, the same entry when something does", () => {
    const own = [READ, SCHEDULE];
    expect(foldDefinitions(own)).toBe(own);
    const entry = entryOf([...own, PERSONA, def("secret_save", "Keep a credential sent in chat.")]);
    expect(entry.description).not.toContain("found by words");
    expect((entry.parameters as { properties: { tool: unknown } }).properties.tool).toEqual({ type: "string", enum: ["schedule", "persona", "secret_save"] });
  });

  test("one MCP tool alone is sent whole: it saves nothing behind an entry", () => {
    expect(names(foldDefinitions([READ, mcpDefinition("docs", "fetch_page", false)]))).toEqual(["read", "docs__fetch_page"]);
  });

  test("the list is the same on every request, whatever was opened", () => {
    const before = JSON.stringify(foldDefinitions([READ, ...DOCS]));
    openFolded(call("use_tool", { tool: "docs__fetch_page" }), [READ, ...DOCS]);
    openFolded(call("use_tool", { tool: "pages" }), [READ, ...DOCS]);
    expect(JSON.stringify(foldDefinitions([READ, ...DOCS]))).toBe(before);
  });
});

describe("what the entry says of them", () => {
  test("one line a server, and the way in: words", () => {
    const sent = entryOf([READ, SCHEDULE, ...DOCS, ...smallServer("mail", 1), ...smallServer("mail", 1).map((one) => ({ ...one, name: "mail__tool_9" }))]);
    expect(sent.description.split("\n")).toEqual([
      "The tools you need less often, in one. Call it with `tool` alone to read what that tool takes, then again with its `args`. A server's tools are found by words: call it with `tool` set to what you want done.",
      "- schedule: Propose work that runs later.",
      "- docs: 4 tools, found by words",
      "- mail: 2 tools, found by words",
    ]);
  });

  test("`tool` is not an enum where a server's tools are behind the entry, and is one where only built-in tools are", () => {
    const properties = (definition: ToolDefinition) => (definition.parameters as { properties: { tool: Record<string, unknown> } }).properties.tool;
    expect(properties(entryOf([READ, ...DOCS]))).toEqual({ type: "string", description: "A tool's name, or words for what you want done." });
    expect(properties(entryOf([READ, SCHEDULE, PERSONA]))).toEqual({ type: "string", enum: ["schedule", "persona"] });
  });

  test("its size does not grow with the server's tools beyond the count in its line", () => {
    const size = (count: number) => JSON.stringify(entryOf([READ, SCHEDULE, PERSONA, ...smallServer("filesystem", count)])).length;
    expect(size(18) - size(0)).toBeLessThan(200);
    expect(size(60) - size(18)).toBe(0);
    // With the reference server's real 18 tools, and again with 60 of them.
    const real = JSON.stringify(entryOf([READ, ...filesystemServer()])).length;
    const sixty = JSON.stringify(entryOf([READ, ...filesystemServer(), ...smallServer("filesystem", 42).map((one) => ({ ...one, name: `filesystem__more_${one.name}` }))])).length;
    expect(sixty).toBe(real);
  });
});

describe("words", () => {
  const all = [READ, SCHEDULE, ...DOCS];
  const ask = (words: unknown, definitions = all) => openFolded(call("use_tool", { tool: words }), definitions)!;

  test("find the tools whose name or description they are in, the exact name and the first sentence of each", () => {
    expect(ask("create a page")).toEqual({
      content: [
        'No tool behind `use_tool` is named "create a page". These match those words:',
        "- docs__create_page: Create a page under a parent.",
        "- docs__fetch_page: Fetch one page by its id and return its text.",
        "- docs__search_pages: Search the pages of the workspace for words.",
        "- docs__list_comments: List the comments on a page, newest first.",
        "Call `use_tool` again with `tool` set to one of those names to read what it takes.",
      ].join("\n"),
      isError: false,
    });
  });

  test("a hit in the name weighs more than one in the description", () => {
    // `comments` is in docs__list_comments' name and in no other's: it leads, though "page" is in every description.
    const lines = ask("page comments").content.split("\n").filter((line) => line.startsWith("- "));
    expect(lines[0]).toStartWith("- docs__list_comments:");
    // Alone, so a tie by name could not put them right: the one with the word in its name is first though it sorts last.
    const apart = [mcpDefinition("docs", "alpha", false, "Makes the report."), mcpDefinition("docs", "zeta_report", false, "Makes a file."), READ];
    expect(ask("report", apart).content.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.split(":")[0])).toEqual(["- docs__zeta_report", "- docs__alpha"]);
    // `schedule`'s only hit is its description ("later"), a `fetch` of one name beats it.
    expect(ask("fetch later").content.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.split(":")[0])).toEqual(["- docs__fetch_page", "- schedule"]);
  });

  test("at most five, and the first sentence only", () => {
    const many = [READ, ...smallServer("docs", 9)];
    const lines = ask("tool", many).content.split("\n").filter((line) => line.startsWith("- "));
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe("- docs__tool_0: Tool number 0.");
  });

  test("a word is a whole word of the name or description, or the start of one", () => {
    expect(ask("SEARCH").content).toContain("- docs__search_pages:");
    expect(ask("sched").content).toContain("- schedule:");
    expect(ask("ag").content).toStartWith("Nothing behind");
  });

  test("nothing found says so, and names the servers and the built-in tools behind the entry", () => {
    expect(ask("weather in Jakarta")).toEqual({
      content: 'Nothing behind `use_tool` matches "weather in Jakarta". It holds the tools schedule and the server docs (4 tools). Call it again with other words, or with a name.',
      isError: true,
    });
  });

  test("a mistyped built-in name is answered the same way", () => {
    expect(ask("schedul").content).toContain("- schedule: Propose work that runs later.");
  });

  test("a name alone reads that tool, as words for it did not; the name with `args` is its call", () => {
    const opened = ask("docs__fetch_page");
    expect(opened.isError).toBe(false);
    expect(opened.content).toStartWith("`use_tool` with tool `docs__fetch_page`. Nothing was done yet: call it again with `args`.");
    expect(opened.content).toContain("Fetch one page by its id and return its text.");
    expect(unfoldCall(call("use_tool", { tool: "docs__fetch_page", args: { path: "/a" } }), all)).toEqual({ id: "c1", name: "docs__fetch_page", arguments: { path: "/a" } });
    expect(unfoldCall(call("use_tool", { tool: "docs__fetch_page", path: "/a" }), all).name).toBe("docs__fetch_page");
  });

  test("an MCP tool's own words are shown as its server wrote them: no name in them is rewritten", () => {
    const odd = [READ, SCHEDULE, mcpDefinition("docs", "plan", false, "Plan with `schedule` first."), mcpDefinition("docs", "other", false)];
    expect(openFolded(call("use_tool", { tool: "docs__plan" }), odd)!.content).toContain("Plan with `schedule` first.");
    expect(inFoldedWords("docs__plan", "Run `schedule` later.", odd)).toBe("Run `schedule` later.");
  });

  test("no `tool` at all, or arguments that were not an object, is told what it takes", () => {
    expect(openFolded(call("use_tool", {}), all)!.content).toStartWith("`use_tool` needs a `tool`: the name of a tool behind it, or words for what you want done.");
    const broken = { ...call("use_tool", {}), argumentsError: { reason: "unexpected end" } } as ToolCall;
    expect(openFolded(broken, all)!.content).toContain("Send `tool`, a tool's name, or words for what you want done, and `args` as an object.");
  });
});

describe("the tool, called by what it is", () => {
  const held = [READ, SCHEDULE, ...DOCS, ...smallServer("kept", 2, true)];

  test("an MCP tool behind the entry is named through it, and one sent whole by its own name", () => {
    expect(asCalled("docs__fetch_page", held)).toBe("use_tool` with tool `docs__fetch_page");
    expect(asCalled("kept__tool_0", held)).toBe("kept__tool_0");
    expect(asCalled("read", held)).toBe("read");
  });

  test("a call by the tool's own name is left as it is, and so is a core tool named through the entry", () => {
    const own = call("docs__fetch_page", { id: "1" });
    expect(unfoldCall(own, held)).toBe(own);
    const core = call("use_tool", { tool: "kept__tool_0", args: { path: "/a" } });
    expect(unfoldCall(core, held)).toBe(core);
  });

  test("an agent that holds one built-in tool from the entry's list and an MCP server is sent both behind it", () => {
    const some = [READ, SCHEDULE, ...DOCS];
    expect(names(foldDefinitions(some))).toEqual(["read", "use_tool"]);
    expect(asCalled("schedule", some)).toBe("use_tool` with tool `schedule");
  });
});

describe("through a whole turn", () => {
  let bench: Bench | undefined;
  afterEach(() => bench?.dispose());

  const tool = (definition: ToolDefinition, ran: { name: string; args: unknown }[], answer: string, requiresApproval = false): [string, Tool] => [
    definition.name,
    { definition, requiresApproval, execute: async (args) => (ran.push({ name: definition.name, args }), { content: answer, isError: false }) } as Tool,
  ];

  test("found by words, read, then called: it runs under its own name, and the person is asked about that name", async () => {
    const ran: { name: string; args: unknown }[] = [];
    const asked: string[] = [];
    const bot = new FakeGateway("telegram:nouva", "telegram");
    const enabled = ["read", ...DOCS.map((one) => one.name)];
    bench = await pipelineBench({
      turns: [
        { toolCalls: [{ id: "c1", name: "use_tool", args: { tool: "make a page" } }] },
        { toolCalls: [{ id: "c2", name: "use_tool", args: { tool: "docs__create_page" } }] },
        { toolCalls: [{ id: "c3", name: "use_tool", args: { tool: "docs__create_page", args: { title: "Plan" } } }] },
        { text: "Made it." },
      ],
      gateway: bot,
      agentToml: `[llm]\nprovider = "test"\n\n[tools]\nenabled = ${JSON.stringify(enabled)}\napproval_required = ["docs__create_page"]\n`,
      config: { security: { approvals: "careful" } },
      deps: { approvals: { available: true, request: async (request: { tool: string }) => (asked.push(request.tool), { status: "approved", by: "gading", decision: "allow-once" }), pending: () => [], expireAll: () => 0 } as never },
    });
    bench.pipeline.setTools(new Map([tool(READ, ran, "a file"), ...DOCS.map((one) => tool(one, ran, "made", one.name === "docs__create_page"))]));
    bench.pipeline.attach();
    bot.receive(envelope({ gatewayId: bot.id, chatId: "814", senderId: "814", timestamp: Date.now(), text: "make a page called Plan" }));
    await bench.pipeline.idle();

    expect(bot.lastText()).toBe("Made it.");
    // The same list on every request, and no server's tool by its own name in it.
    for (const request of bench.requests) {
      expect((request.tools as { function: { name: string } }[]).map((one) => one.function.name)).toEqual(["read", "use_tool"]);
    }
    expect(ran).toEqual([{ name: "docs__create_page", args: { title: "Plan" } }]);
    const results = (bench.requests[3].messages as { role: string; content: string }[]).filter((message) => message.role === "tool").map((message) => message.content);
    expect(results[0]).toStartWith('No tool behind `use_tool` is named "make a page". These match those words:\n- docs__create_page:');
    expect(results[1]).toStartWith("`use_tool` with tool `docs__create_page`. Nothing was done yet");
    expect(results[2]).toBe("made");
    const turn = bench.turns.latestForSession(sessionIdFor({ agentId: "nouva", gatewayId: bot.id, chatId: "814" }))!;
    expect(bench.turns.stepsSince(turn.id, 0).filter((step) => step.kind === "tool").map((step) => step.name)).toEqual(["use_tool", "use_tool", "docs__create_page"]);
    expect(asked).toEqual(["docs__create_page"]);
  });

  test("a call by the tool's own name still runs, and is gated the same", async () => {
    const ran: { name: string; args: unknown }[] = [];
    const asked: string[] = [];
    const bot = new FakeGateway("telegram:nouva", "telegram");
    const enabled = ["read", ...DOCS.map((one) => one.name)];
    bench = await pipelineBench({
      turns: [{ toolCalls: [{ id: "c1", name: "docs__create_page", args: { title: "Plan" } }] }, { text: "Done." }],
      gateway: bot,
      agentToml: `[llm]\nprovider = "test"\n\n[tools]\nenabled = ${JSON.stringify(enabled)}\napproval_required = ["docs__create_page"]\n`,
      config: { security: { approvals: "careful" } },
      deps: { approvals: { available: true, request: async (request: { tool: string }) => (asked.push(request.tool), { status: "approved", by: "gading", decision: "allow-once" }), pending: () => [], expireAll: () => 0 } as never },
    });
    bench.pipeline.setTools(new Map([tool(READ, ran, "a file"), ...DOCS.map((one) => tool(one, ran, "made", one.name === "docs__create_page"))]));
    bench.pipeline.attach();
    bot.receive(envelope({ gatewayId: bot.id, chatId: "814", senderId: "814", timestamp: Date.now(), text: "make a page" }));
    await bench.pipeline.idle();

    expect(ran).toEqual([{ name: "docs__create_page", args: { title: "Plan" } }]);
    expect(asked).toEqual(["docs__create_page"]);
  });
});
