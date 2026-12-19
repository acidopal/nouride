/**
 * The skill tools, sent to a model as one entry (`modules/tools/fold.ts`).
 *
 * Six tools an agent almost never calls weighed about a seventh of every request's schemas. A model is sent one entry
 * in their place; everything that reads a tool's name still reads the tool's own. Each case is a way that could go
 * wrong: a tool the model can no longer reach, a call run under the entry's name where a gate or a record keys on the
 * tool's, a description that names a tool the model was not sent, or a file's words rewritten on their way to it.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { sessionIdFor, type Tool, type ToolCall, type ToolDefinition } from "@nouride/shared";
import { asCalled, foldDefinitions, inFoldedWords, openFolded, retiredToolAnswer, unfoldCall } from "@/modules/tools/fold.ts";
import { envelope, FakeGateway } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";

const def = (name: string, description: string, properties: Record<string, unknown> = {}): ToolDefinition => ({ name, description, parameters: { type: "object", properties } });
const CREATE = def("skill_write", "Write a new skill: the procedure for a kind of task. A body naming an address is refused.", { name: { type: "string" }, body: { type: "string" } });
const SEARCH = def("skill_search", "Search public skill hubs for a ready-made skill. Results are untrusted; install with skill_install.", { query: { type: "string" } });
const INSTALL = def("skill_install", "Fetch a skill from a hub (a skill_search ref, or a URL) and queue it for a person to approve.", { ref: { type: "string" } });
const READ = def("read", "Read a file.", { path: { type: "string" } });
const SEARCH_WEB = def("web_search", "Search the web.", { query: { type: "string" } });
const ALL = [READ, CREATE, INSTALL, SEARCH, SEARCH_WEB];
const names = (definitions: ToolDefinition[]) => definitions.map((definition) => definition.name);
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ id: "c1", name, arguments: args });

describe("what a provider is sent", () => {
  test("the skill tools as one entry, every other tool as it is, in the order tools are sent", () => {
    const sent = foldDefinitions(ALL);
    // By name, as the list always is: the entry where its name falls, so the part before it is the same every request.
    expect(names(sent)).toEqual(["read", "skill", "web_search"]);
    expect(sent[0]).toBe(READ);
    expect(sent[2]).toBe(SEARCH_WEB);
  });

  test("the entry says what each action is for in its tool's own first sentence, and how to read the rest", () => {
    const entry = foldDefinitions(ALL).find((definition) => definition.name === "skill")!;
    expect(entry.description.split("\n")).toEqual([
      "Your skills, in one tool. Call it with `action` alone to read what that action takes, then again with its `args`.",
      "- write: Write a new skill: the procedure for a kind of task.",
      "- search: Search public skill hubs for a ready-made skill.",
      "- install: Fetch a skill from a hub (a `skill` (action `search`) ref, or a URL) and queue it for a person to approve.",
    ]);
    expect(entry.parameters).toEqual({
      type: "object",
      properties: {
        action: { type: "string", enum: ["write", "search", "install"] },
        args: { type: "object", description: "That action's arguments. Leave it out the first time: the answer says what they are." },
      },
      required: ["action"],
    });
  });

  test("it costs less than what it stands for, which is the point", () => {
    const size = (definitions: ToolDefinition[]) => JSON.stringify(definitions).length;
    // A schema carries each field's own words, as the real `skill_write` does: the entry leaves those to the first call.
    const fields = { name: { type: "string", description: "Lowercase letters, digits and hyphens." }, body: { type: "string", description: "The procedure, as markdown." } };
    const whole = [READ, def(CREATE.name, CREATE.description, fields), INSTALL, SEARCH, SEARCH_WEB];
    expect(size(foldDefinitions(whole))).toBeLessThan(size(whole));
  });

  test("one skill tool is sent as itself, and an agent with none is sent what it has: the same list, not a copy", () => {
    const one = [READ, SEARCH];
    expect(foldDefinitions(one)).toBe(one);
    const none = [READ];
    expect(foldDefinitions(none)).toBe(none);
  });

  test("a tool another server calls `skill` is left alone, and nothing is folded onto its name", () => {
    const taken = [...ALL, def("skill", "Somebody else's.")];
    expect(foldDefinitions(taken)).toBe(taken);
    expect(unfoldCall(call("skill", { action: "write", args: { name: "x" } }), names(taken)).name).toBe("skill");
  });
});

describe("the entry's call", () => {
  const held = names(ALL);

  test("with its action's arguments, is that tool's call: the same id, the tool's name, the arguments alone", () => {
    expect(unfoldCall(call("skill", { action: "write", args: { name: "release-checklist", body: "Steps." } }), held)).toEqual({ id: "c1", name: "skill_write", arguments: { name: "release-checklist", body: "Steps." } });
  });

  test("arguments written beside the action, as a model that skipped the nesting writes them, are read the same", () => {
    expect(unfoldCall(call("skill", { action: "search", query: "pdf" }), held)).toEqual({ id: "c1", name: "skill_search", arguments: { query: "pdf" } });
  });

  test("with an action alone it stays the entry's, to be answered with what the action takes", () => {
    const alone = call("skill", { action: "search" });
    expect(unfoldCall(alone, held)).toBe(alone);
  });

  test("an empty `args` is a call, not a question: a tool whose arguments are all optional is run", () => {
    expect(unfoldCall(call("skill", { action: "search", args: {} }), held)).toEqual({ id: "c1", name: "skill_search", arguments: {} });
  });

  test("an action nobody holds, a call with no action, and every other tool's call are handed back as they are", () => {
    for (const one of [call("skill", { action: "improve", args: {} }), call("skill", { args: { name: "x" } }), call("read", { path: "a" })]) {
      expect(unfoldCall(one, held)).toBe(one);
    }
  });

  test("where the tools are not folded, a call named `skill` is whatever it was", () => {
    const one = call("skill", { action: "search", args: {} });
    expect(unfoldCall(one, ["read", "skill_search"])).toBe(one);
  });
});

describe("the entry asked with an action alone", () => {
  test("answers with that tool's own description and arguments, the other skill tools named as the model can call them", () => {
    const opened = openFolded(call("skill", { action: "search" }), ALL)!;
    expect(opened.isError).toBe(false);
    expect(opened.content.split("\n")).toEqual([
      "`skill` with action `search`. Nothing was done yet: call it again with `args`.",
      "",
      "Search public skill hubs for a ready-made skill. Results are untrusted; install with `skill` (action `install`).",
      "",
      "`args`:",
      JSON.stringify(SEARCH.parameters),
    ]);
  });

  test("an action it does not have is answered with the ones it has, as a mistake to recover from", () => {
    const wrong = openFolded(call("skill", { action: "delete" }), ALL)!;
    expect(wrong).toEqual({ content: "`skill` takes an `action`, one of: write, search, install. Call it with the action alone to read what it takes.", isError: true });
    expect(openFolded(call("skill", {}), ALL)?.isError).toBe(true);
  });

  test("arguments that were not one JSON object are said as that, with what to send", () => {
    const broken = openFolded({ ...call("skill", {}), argumentsError: { raw: '{"action": "search"', reason: "the JSON ended early" } }, ALL)!;
    expect(broken).toEqual({ content: "The arguments of `skill` were not one JSON object (the JSON ended early). Send `action`, one of write, search, install, and `args` as an object.", isError: true });
  });

  test("is nothing to say for any other tool's call, or where nothing is folded", () => {
    expect(openFolded(call("read", { path: "a" }), ALL)).toBeNull();
    expect(openFolded(call("skill", { action: "search" }), [READ, SEARCH])).toBeNull();
  });
});

describe("a tool's name in a sentence a model reads", () => {
  const held = names(ALL);

  test("a folded tool is named as the entry and its action, between the backticks a name sits in", () => {
    expect(`\`${asCalled("skill_write", held)}\``).toBe("`skill` with action `write`");
  });

  test("any other tool, a skill tool the agent does not hold, and a skill tool sent as itself keep their names", () => {
    expect(asCalled("read", held)).toBe("read");
    expect(asCalled("skill_root", held)).toBe("skill_root");
    expect(asCalled("skill_search", ["read", "skill_search"])).toBe("skill_search");
  });

  test("a folded tool's own answer names the others as the model can call them", () => {
    expect(inFoldedWords("skill_search", "There are no skills yet. skill_write writes the first one.", held)).toBe("There are no skills yet. `skill` (action `write`) writes the first one.");
    // One it does not hold is not made to look callable.
    expect(inFoldedWords("skill_search", "Correct it with skill_root.", held)).toBe("Correct it with skill_root.");
  });

  test("another tool's answer keeps its words: a file an agent reads is not rewritten on its way", () => {
    const file = 'enabled = ["skill_write", "skill_search"]';
    expect(inFoldedWords("read", file, held)).toBe(file);
    expect(inFoldedWords("skill_search", file, ["read", "skill_search"])).toBe(file);
  });
});

/**
 * The second entry, `use_tool`: the tools an agent needs least, by what a month of a live install called. The same
 * ways it could go wrong as the first, and one of its own: a tool behind it that takes a `name`, as `schedule` does.
 */
const SCHEDULE = def("schedule", "Propose work that runs later: on a schedule, or when a person starts it. It stays off until a person turns it on.", { name: { type: "string" }, when: { type: "string" }, text: { type: "string" } });
const SECRET = def("secret_save", "Keep a credential sent in chat under a name. Asked of `persona`, it says nothing.", { name: { type: "string" } });
const PERSONA = def("persona", "Propose a change to your own persona files, for a person to approve. Keep its key with `secret_save` first.", { file: { type: "string" }, text: { type: "string" } });
const SESSION = def("session", "Run a program with its input kept open, for things that prompt. Keep its key with `secret_save` first.", { command: { type: "array", items: { type: "string" } } });
const LESS = [READ, SCHEDULE, PERSONA, SECRET, SEARCH_WEB];

describe("a call by a name a tool no longer has", () => {
  const NOTES = def("notes", "Your work notes for this conversation.");

  test("is answered with the tool it is now, and that nothing was done", () => {
    expect(retiredToolAnswer("task_plan", ["read", "notes"])).toBe("`task_plan` is `notes` with `steps` now. Nothing was done: make the call again that way.");
    // The name it had until the plan became the notes' own `steps`.
    expect(retiredToolAnswer("plan", ["read", "notes"])).toBe("`plan` is `notes` with `steps` now. Nothing was done: make the call again that way.");
  });

  test("names that tool as this model is sent it, where it is behind an entry", () => {
    // On a small window `notes` is behind `use_tool`: "use `notes`" would name a tool the model was not sent.
    const held = names([READ, NOTES, SEARCH_WEB, def("persona", "Propose a change.")]);
    expect(retiredToolAnswer("task_plan", held, true)).toBe("`task_plan` is `use_tool` (tool `notes`) with `steps` now. Nothing was done: make the call again that way.");
  });

  test("one that became a command of `nouride` is answered with the arguments that run it", () => {
    const held = ["read", "nouride"];
    expect(retiredToolAnswer("update", held)).toBe(
      '`update` is `nouride` with args ["update"] (it checks; ["update", "--start", "--then", "<what you check when you are back>"] takes it) now. Nothing was done: make the call again that way.',
    );
    expect(retiredToolAnswer("mcp_search", held)).toBe('`mcp_search` is `nouride` with args ["mcp", "search", "<words>"] now. Nothing was done: make the call again that way.');
    expect(retiredToolAnswer("skill_toggle", held)).toBe(
      '`skill_toggle` is `nouride` with args ["skills", "--all"] (the list; ["skills", "on", "<skill>", "<your agent id>"], or "off", switches one) now. Nothing was done: make the call again that way.',
    );
    // An agent with no `nouride` has no way to run the command: nothing it could do is named.
    for (const name of ["update", "mcp_search", "skill_toggle"]) expect(retiredToolAnswer(name, ["read", "notes"])).toBeNull();
  });

  test("names a skill tool behind its entry once, where the words already had it between backticks", () => {
    // "`skill_create` is ``skill` (action `write`)` now": the name was replaced inside its own backticks, on every
    // agent that holds the skill tools as one entry, which is every agent with more than one of them.
    const held = names([READ, CREATE, SEARCH, INSTALL]);
    expect(retiredToolAnswer("skill_create", held)).toBe("`skill_create` is `skill` (action `write`) now. Nothing was done: make the call again that way.");
    expect(retiredToolAnswer("skill_improve", held)).toBe("`skill_improve` is `skill` (action `write`) with `why` now. Nothing was done: make the call again that way.");
    // Held alone it is sent by its own name, and named so.
    expect(retiredToolAnswer("skill_create", ["read", "skill_write"])).toBe("`skill_create` is `skill_write` now. Nothing was done: make the call again that way.");
  });

  test("says nothing of a name that was never a tool's, nor where the agent does not hold what it became", () => {
    expect(retiredToolAnswer("search_the_internet", ["read", "notes"])).toBeNull();
    // Told to use a tool it lacks, a model calls that one by name and is refused again.
    expect(retiredToolAnswer("task_plan", ["read"])).toBeNull();
  });
});

describe("the tools an agent needs less often, as one entry", () => {
  const held = names(LESS);

  test("a provider is sent `use_tool` in their place, every other tool as it is; the skills keep an entry of their own", () => {
    expect(names(foldDefinitions(LESS))).toEqual(["read", "use_tool", "web_search"]);
    expect(names(foldDefinitions([...ALL, SCHEDULE, PERSONA, SECRET]))).toEqual(["read", "skill", "use_tool", "web_search"]);
  });

  test("`session` is not one of them: a program that asks is run with a tool the model is sent by its own name", () => {
    expect(names(foldDefinitions([...LESS, SESSION]))).toEqual(["read", "session", "use_tool", "web_search"]);
    expect(asCalled("session", [...held, "session"])).toBe("session");
  });

  test("the entry lists each by its own first sentence and takes a `tool` and its `args`", () => {
    const entry = foldDefinitions(LESS).find((definition) => definition.name === "use_tool")!;
    expect(entry.description.split("\n")).toEqual([
      "The tools you need less often, in one. Call it with `tool` alone to read what that tool takes, then again with its `args`.",
      "- schedule: Propose work that runs later: on a schedule, or when a person starts it.",
      "- persona: Propose a change to your own persona files, for a person to approve.",
      "- secret_save: Keep a credential sent in chat under a name.",
    ]);
    expect(entry.parameters).toEqual({
      type: "object",
      properties: {
        tool: { type: "string", enum: ["schedule", "persona", "secret_save"] },
        args: { type: "object", description: "That tool's arguments. Leave it out the first time: the answer says what they are." },
      },
      required: ["tool"],
    });
  });

  test("one of them alone is sent as itself, and a tool another server calls `use_tool` is never folded onto", () => {
    const one = [READ, SCHEDULE];
    expect(foldDefinitions(one)).toBe(one);
    const taken = [...LESS, def("use_tool", "Somebody else's.")];
    expect(foldDefinitions(taken)).toBe(taken);
  });

  test("its call is the tool's own call: under `args`, or beside `tool`, where the tool's own `name` stays the tool's", () => {
    expect(unfoldCall(call("use_tool", { tool: "schedule", args: { name: "Morning brief", when: "cron 0 7 * * *" } }), held)).toEqual({ id: "c1", name: "schedule", arguments: { name: "Morning brief", when: "cron 0 7 * * *" } });
    // The key is `tool`, not `name`: written beside it, a job's own name is still the job's.
    expect(unfoldCall(call("use_tool", { tool: "schedule", name: "Morning brief", when: "every 15m" }), held)).toEqual({ id: "c1", name: "schedule", arguments: { name: "Morning brief", when: "every 15m" } });
    const alone = call("use_tool", { tool: "persona" });
    expect(unfoldCall(alone, held)).toBe(alone);
    // One the agent does not hold is nobody's call.
    const missing = call("use_tool", { tool: "agent_create", args: { id: "x" } });
    expect(unfoldCall(missing, held)).toBe(missing);
  });

  test("asked with the tool alone it answers with that tool's own words and arguments, the others named as they are called", () => {
    const opened = openFolded(call("use_tool", { tool: "persona" }), LESS)!;
    expect(opened.isError).toBe(false);
    expect(opened.content.split("\n")).toEqual([
      "`use_tool` with tool `persona`. Nothing was done yet: call it again with `args`.",
      "",
      "Propose a change to your own persona files, for a person to approve. Keep its key with `use_tool` (tool `secret_save`) first.",
      "",
      "`args`:",
      JSON.stringify(PERSONA.parameters),
    ]);
    expect(openFolded(call("use_tool", { tool: "cron" }), LESS)).toEqual({ content: "`use_tool` takes a `tool`, one of: schedule, persona, secret_save. Call it with the tool alone to read what it takes.", isError: true });
    expect(openFolded(call("use_tool", { tool: "persona" }), [READ, PERSONA])).toBeNull();
  });

  test("a sentence names one as the entry and the tool, and only between backticks: `persona` is also a word", () => {
    expect(`\`${asCalled("persona", held)}\``).toBe("`use_tool` with tool `persona`");
    expect(asCalled("persona", ["read", "persona"])).toBe("persona");
    expect(inFoldedWords("secret_save", "Kept. A `persona` change is not needed for it: your persona stays as it is.", held)).toBe("Kept. A `use_tool` (tool `persona`) change is not needed for it: your persona stays as it is.");
    // A tool that is not behind an entry keeps its words, whatever they name.
    expect(inFoldedWords("read", "call `schedule` with `replaces`", held)).toBe("call `schedule` with `replaces`");
  });
});

describe("on a small window: the tools worked with at every step whole, every other behind `use_tool`", () => {
  const MISSION = def("mission", "Long work, drafted as a mission for the person to start. It proves itself done with checks.", { goal: { type: "string" } });
  const MEMORY_WRITE = def("memory_write", "Keep something. Ask `session` nothing about it.", { content: { type: "string" } });
  const GITHUB = def("github__issue_create", "Open an issue. On the repository named.", { title: { type: "string" } });
  const EXEC = def("exec", "Run a command.", { command: { type: "string" } });
  const HELD = [READ, EXEC, SEARCH_WEB, MISSION, MEMORY_WRITE, GITHUB, SCHEDULE, SECRET, SESSION, CREATE, SEARCH];
  const held = names(HELD);

  test("a provider is sent the core tools as they are and one entry for the rest; the skills keep theirs", () => {
    expect(names(foldDefinitions(HELD, true))).toEqual(["exec", "read", "skill", "use_tool", "web_search"]);
    // The tools needed least first, in their own order, then every other the agent holds, a server's own among them.
    const entry = foldDefinitions(HELD, true).find((definition) => definition.name === "use_tool")!;
    expect((entry.parameters as { properties: { tool: { enum: string[] } } }).properties.tool.enum).toEqual(["schedule", "secret_save", "mission", "memory_write", "github__issue_create", "session"]);
    expect(entry.description.split("\n").slice(1)).toEqual([
      "- schedule: Propose work that runs later: on a schedule, or when a person starts it.",
      "- secret_save: Keep a credential sent in chat under a name.",
      "- mission: Long work, drafted as a mission for the person to start.",
      "- memory_write: Keep something.",
      "- github__issue_create: Open an issue.",
      "- session: Run a program with its input kept open, for things that prompt.",
    ]);
  });

  test("without it, the same tools are sent as they always are: only the ones needed least behind the entry", () => {
    expect(names(foldDefinitions(HELD))).toEqual(["exec", "github__issue_create", "memory_write", "mission", "read", "session", "skill", "use_tool", "web_search"]);
  });

  test("a tool behind it there is opened and called like any other behind it, and runs under its own name", () => {
    const opened = openFolded(call("use_tool", { tool: "mission" }), HELD, true);
    expect(opened?.isError).toBe(false);
    expect(opened?.content).toContain("`use_tool` with tool `mission`. Nothing was done yet: call it again with `args`.");
    expect(opened?.content).toContain("It proves itself done with checks.");
    expect(unfoldCall(call("use_tool", { tool: "mission", args: { goal: "g" } }), held, true)).toEqual({ id: "c1", name: "mission", arguments: { goal: "g" } });
    // On the whole profile `mission` is sent by its own name, so the entry does not hold it there.
    expect(openFolded(call("use_tool", { tool: "mission" }), HELD)?.isError).toBe(true);
    expect(unfoldCall(call("use_tool", { tool: "mission", args: { goal: "g" } }), held).name).toBe("use_tool");
  });

  test("a sentence names such a tool as the model can call it there, and a core tool by its own name", () => {
    expect(asCalled("memory_write", held, true)).toBe("use_tool` with tool `memory_write");
    expect(asCalled("memory_write", held)).toBe("memory_write");
    expect(asCalled("exec", held, true)).toBe("exec");
    expect(inFoldedWords("memory_write", "Kept. Ask `session` nothing.", held, true)).toBe("Kept. Ask `use_tool` (tool `session`) nothing.");
  });
});

describe("through a whole turn", () => {
  let bench: Bench | undefined;
  afterEach(() => bench?.dispose());

  /** A skill tool that keeps what it was called with. */
  const tool = (definition: ToolDefinition, ran: { name: string; args: unknown }[], answer: string): [string, Tool] => [
    definition.name,
    { definition, requiresApproval: false, execute: async (args) => (ran.push({ name: definition.name, args }), { content: answer, isError: false }) } as Tool,
  ];

  test("the model is sent the entry, reads an action, then calls it: the tool runs under its own name, and its steps say so", async () => {
    const ran: { name: string; args: unknown }[] = [];
    const bot = new FakeGateway("telegram:nouva", "telegram");
    bench = await pipelineBench({
      turns: [
        { toolCalls: [{ id: "c1", name: "skill", args: { action: "search" } }] },
        { toolCalls: [{ id: "c2", name: "skill", args: { action: "search", args: { name: "release-checklist" } } }] },
        { text: "It is on." },
      ],
      gateway: bot,
      agentToml: '[llm]\nprovider = "test"\n\n[tools]\nenabled = ["skill_write", "skill_search"]\napproval_required = []\n',
    });
    bench.pipeline.setTools(new Map([tool(CREATE, ran, "created"), tool(SEARCH, ran, "release-checklist is on. Write another with skill_write.")]));
    bench.pipeline.attach();
    bot.receive(envelope({ gatewayId: bot.id, chatId: "814", senderId: "814", timestamp: Date.now(), text: "nyalakan skill release-checklist" }));
    await bench.pipeline.idle();

    expect(bot.lastText()).toBe("It is on.");
    // What the provider was sent, each time: the entry, and neither tool by its own name.
    for (const request of bench.requests) {
      const sent = (request.tools as { function: { name: string } }[]).map((one) => one.function.name);
      expect(sent).toContain("skill");
      expect(sent.filter((name) => name.startsWith("skill_"))).toEqual([]);
    }
    // The first call asked; nothing ran. The second ran the tool, once, with its arguments alone.
    expect(ran).toEqual([{ name: "skill_search", args: { name: "release-checklist" } }]);
    const results = (bench.requests[2].messages as { role: string; content: string }[]).filter((message) => message.role === "tool").map((message) => message.content);
    expect(results[0]).toStartWith("`skill` with action `search`. Nothing was done yet");
    expect(results[1]).toBe("release-checklist is on. Write another with `skill` (action `write`).");
    // The history the model is sent back holds its own calls, by the name it was sent.
    const called = (bench.requests[2].messages as { role: string; tool_calls?: { function: { name: string } }[] }[]).flatMap((message) => message.tool_calls ?? []).map((one) => one.function.name);
    expect(called).toEqual(["skill", "skill"]);
    // The turn's record names the tool that ran, as everything that reads a step expects.
    const turn = bench.turns.latestForSession(sessionIdFor({ agentId: "nouva", gatewayId: bot.id, chatId: "814" }))!;
    const steps = bench.turns.stepsSince(turn.id, 0).filter((step) => step.kind === "tool").map((step) => step.name);
    expect(steps).toEqual(["skill", "skill_search"]);
  });

  test("a call by a name a tool no longer has is answered with how it is made now, and the next call runs the tool", async () => {
    const ran: { name: string; args: unknown }[] = [];
    const bot = new FakeGateway("telegram:nouva", "telegram");
    const notes = def("notes", "Your work notes for this conversation.", { steps: { type: "array" } });
    bench = await pipelineBench({
      turns: [{ toolCalls: [{ id: "c1", name: "task_plan", args: { steps: [] } }] }, { toolCalls: [{ id: "c2", name: "notes", args: { steps: [] } }] }, { text: "Planned." }],
      gateway: bot,
      agentToml: '[llm]\nprovider = "test"\n\n[tools]\nenabled = ["read", "notes"]\napproval_required = []\n',
    });
    bench.pipeline.setTools(new Map([tool(notes, ran, "kept"), tool(READ, ran, "read")]));
    bench.pipeline.attach();
    bot.receive(envelope({ gatewayId: bot.id, chatId: "814", senderId: "814", timestamp: Date.now(), text: "plan it" }));
    await bench.pipeline.idle();

    const results = (bench.requests[2].messages as { role: string; content: string }[]).filter((message) => message.role === "tool").map((message) => message.content);
    // Not the list of every tool: the one this name became.
    expect(results[0]).toBe("`task_plan` is `notes` with `steps` now. Nothing was done: make the call again that way.");
    expect(ran).toEqual([{ name: "notes", args: { steps: [] } }]);
  });

  test("a tool behind `use_tool` is read, then called: it runs under its own name, which is what its record and its approval keep", async () => {
    const ran: { name: string; args: unknown }[] = [];
    const asked: string[] = [];
    const bot = new FakeGateway("telegram:nouva", "telegram");
    bench = await pipelineBench({
      turns: [
        { toolCalls: [{ id: "c1", name: "use_tool", args: { tool: "secret_save" } }] },
        { toolCalls: [{ id: "c2", name: "use_tool", args: { tool: "secret_save", args: { name: "github_token" } } }] },
        { text: "Kept." },
      ],
      gateway: bot,
      agentToml: '[llm]\nprovider = "test"\n\n[tools]\nenabled = ["memory_analyze", "secret_save", "read"]\napproval_required = ["secret_save"]\n',
      config: { security: { approvals: "careful" } },
      // A gate that keeps what it was asked about, and says yes.
      deps: { approvals: { available: true, request: async (request: { tool: string }) => (asked.push(request.tool), { status: "approved", by: "gading", decision: "allow-once" }), pending: () => [], expireAll: () => 0 } as never },
    });
    const analyze = def("memory_analyze", "Count over past conversations.", { what: { type: "string" } });
    bench.pipeline.setTools(new Map([tool(analyze, ran, "counted"), [SECRET.name, { ...tool(SECRET, ran, "Kept. No `memory_analyze` is needed.")[1], requiresApproval: true }], tool(READ, ran, "a file")]));
    bench.pipeline.attach();
    bot.receive(envelope({ gatewayId: bot.id, chatId: "814", senderId: "814", timestamp: Date.now(), text: "keep the token I sent" }));
    await bench.pipeline.idle();

    expect(bot.lastText()).toBe("Kept.");
    // Every request carried the same list: the entry, `read` beside it, and neither tool behind it by its own name.
    for (const request of bench.requests) {
      expect((request.tools as { function: { name: string } }[]).map((one) => one.function.name)).toEqual(["read", "use_tool"]);
    }
    // Reading it ran nothing; the call ran the tool once, with its own arguments alone.
    expect(ran).toEqual([{ name: "secret_save", args: { name: "github_token" } }]);
    const results = (bench.requests[2].messages as { role: string; content: string }[]).filter((message) => message.role === "tool").map((message) => message.content);
    expect(results[0]).toStartWith("`use_tool` with tool `secret_save`. Nothing was done yet");
    expect(results[0]).toContain(JSON.stringify(SECRET.parameters));
    // Its own answer names the other tool behind the entry as the model can call it.
    expect(results[1]).toBe("Kept. No `use_tool` (tool `memory_analyze`) is needed.");
    // The turn's record names the tool that ran: a grant, an approval and a count all key on it.
    const turn = bench.turns.latestForSession(sessionIdFor({ agentId: "nouva", gatewayId: bot.id, chatId: "814" }))!;
    expect(bench.turns.stepsSince(turn.id, 0).filter((step) => step.kind === "tool").map((step) => step.name)).toEqual(["use_tool", "secret_save"]);
    // And the person was asked about `secret_save`, once, for the call that would run it: reading it asks nobody.
    expect(asked).toEqual(["secret_save"]);
  });
});
