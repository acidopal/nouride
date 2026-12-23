/**
 * Tools an agent rarely calls, sent to a model as one entry each group.
 *
 * Every tool an agent holds is sent whole with every request of every step. Two groups of them are sent as one entry
 * instead, which names what each tool does in a line; called with the tool's name alone it answers with that tool's
 * own description and arguments, and called again with them it is that tool's call.
 *
 * - `skill`: the six that manage an agent's skills. They weigh about a seventh of all the built-in schemas together,
 *   and on a month of a live install (13,823 tool calls) they were called once.
 * - `use_tool`: the ones an agent needs least (`LESS_OFTEN`), by what a month of a live install called.
 *
 * An MCP server's tools are behind `use_tool` too, without a line each: the entry names the server and how many tools it
 * has there, and a tool is found by words (`fold-words.ts`) or called by its exact name. A server or a tool the install
 * marked core in `agents/mcp.toml` is sent whole.
 *
 * Only what the model is sent changes. The tools keep their names everywhere a name is read: a pack's `[tools]`, a
 * standing grant, an approval, the audit log, a turn's steps. The call is given its tool's name back before anything
 * runs (`unfoldCall`), and one made by the old name still runs. The list a provider is sent is the same on every
 * request of an agent, whatever was opened, so the prefix a provider caches is not moved by reading a tool.
 *
 * On a window too small for all of that (`compact`, decided when a turn is planned: `llm/executor/profile.ts`), only
 * the tools an agent works with at every step are sent whole (`CORE`), and every other one it holds is behind
 * `use_tool`.
 */

import { RETIRED_TOOLS, type ToolCall, type ToolDefinition, type ToolResult } from "@nouride/shared";
import { foundByWords, type Behind } from "./fold-words.ts";

/**
 * The tools sent behind `use_tool`, in the order the entry lists them.
 *
 * Chosen by what was called, not by guess. Of 20,820 finished tool calls over a month of a live install, the coding
 * CLIs' own among them, `schedule` was 15, `secret_save` 5, `memory_analyze` 3, and `agent_create`, `agent_configure`
 * and `persona` none. On a later month of the same install `delegate` was 26 calls, `attachment_read` 32 and
 * `ask_choice` 5, and the three were about 3,750 characters of every request: a file that arrives is named in its
 * message and `attachment_read` is for one sent earlier, a choice is offered a few times a month, and the harness
 * line that names a helper names it as the model is sent it. Opening one costs a round trip the first time it is
 * needed in a conversation, which is the price. `agent_search` is for the agent a prompt does not name, on a box with
 * more of them than the office seats: by what it is for, rare. So is `agent_copy`, for a sign-in or a file an agent
 * lacks: the skill that signs in to sites says when.
 *
 * Not here, though as rare: `person`, which a name given in a message leads to at once. Not `mission` or `work`: a
 * mission's own turn calls `mission` every time. Nor `session`: a model that does not reach for it runs the program
 * with `exec`, which can only wait out its timeout at the prompt, and a program that asks cannot wait for a tool to be
 * opened first.
 */
const LESS_OFTEN = ["schedule", "agent_create", "agent_configure", "memory_analyze", "persona", "secret_save", "delegate", "attachment_read", "ask_choice", "agent_search", "agent_copy"] as const;

/**
 * The tools sent whole on a small window: what an agent reads, writes, finds and runs with, and where it looks things
 * up. About 12,000 characters of schema together, where every built-in tool is about 37,000 as sent. A tool that is
 * not here still works there: it is opened once through `use_tool`, a round trip, and called.
 */
const CORE: readonly string[] = ["read", "write", "edit", "glob", "grep", "exec", "web_search", "web_fetch", "memory"];

/**
 * The tools lent by name to a coding CLI that sends every lent schema with each of its requests (`"lent"`). By what a
 * month of a live install's CLI agents called of Nouride's: these were 986 of 1,048 lent calls, under the names they had then. Every other lent
 * tool is behind `use_tool` there, Nouride's own shell, files and web among them, which a CLI has of its own and
 * reaches for a credential or a job that outlives its turn.
 */
const LENT_CORE: readonly string[] = ["memory_write", "nouride", "mission", "notes", "work", "memory", "send", "ask_agent"];

/**
 * How a toolset is sent: as it is to any agent (`false`), on a small window (`true`, the compact profile), or as a
 * coding CLI that sends every schema each request is lent it (`"lent"`).
 */
export type Folded = boolean | "lent";

/** One group of tools sent as one entry. */
interface Entry {
  /** The entry's name, as the model is sent it. */
  name: string;
  /** The argument that says which tool. */
  key: string;
  /** That argument in a sentence, with its article: "an `action`", "a `tool`". */
  article: string;
  /** The entry's own first line. */
  intro: string;
  /** What `args` is, in the entry's schema. */
  args: string;
  /** Each value of `key` and the tool it is, in the order the entry lists them. */
  members: readonly (readonly [string, string])[];
}

const SKILL: Entry = {
  name: "skill",
  key: "action",
  article: "an",
  intro: "Your skills, in one tool. Call it with `action` alone to read what that action takes, then again with its `args`.",
  args: "That action's arguments. Leave it out the first time: the answer says what they are.",
  // In the order a person meets them.
  members: [
    ["write", "skill_write"],
    ["search", "skill_search"],
    ["install", "skill_install"],
    ["root", "skill_root"],
  ],
};

const USE_TOOL: Entry = {
  name: "use_tool",
  // Not `name`: several of these tools take a `name` of their own, and a model that writes the arguments beside the
  // key instead of under `args` would have one stand for both.
  key: "tool",
  article: "a",
  intro: "The tools you need less often, in one. Call it with `tool` alone to read what that tool takes, then again with its `args`.",
  args: "That tool's arguments. Leave it out the first time: the answer says what they are.",
  members: LESS_OFTEN.map((name) => [name, name] as const),
};

const ENTRIES: readonly Entry[] = [SKILL, USE_TOOL];

/** A tool the agent holds, as this file reads it: its name, and where it comes from when it is an MCP server's. */
export type Held = Pick<ToolDefinition, "name" | "origin">;

const nameOf = (held: readonly Held[]): string[] => held.map((tool) => tool.name);

/**
 * The MCP tools behind `use_tool`, with no line each: every one the agent holds, but those the install marked core
 * (`McpServerConfig.core`, `coreTools`) on a window that fits them. On a small window every one, core or not: there
 * the window beats the mark, as it beat the tools sent whole before. Not for a coding CLI's lent tools, which are
 * Nouride's own.
 */
function mcpBehind(held: readonly Held[], compact: Folded): readonly Held[] {
  if (compact === "lent") return [];
  return held.filter((tool) => tool.origin && (compact === true || !tool.origin.core));
}

/**
 * The entries these tools are sent behind. On a small window, and lent to a coding CLI that sends every schema,
 * `use_tool` holds every tool that is not one of that case's core ones or a skill tool: the ones it always holds
 * first, in their order, then the rest as the agent holds them.
 */
function entriesFor(held: readonly Held[], compact: Folded): readonly Entry[] {
  if (!compact) return ENTRIES;
  const apart = new Set([...(compact === "lent" ? LENT_CORE : CORE), ...SKILL.members.map(([, tool]) => tool), SKILL.name, USE_TOOL.name]);
  const rest = nameOf(held.filter((tool) => compact === "lent" || !tool.origin)).filter((name) => !apart.has(name));
  const less: readonly string[] = LESS_OFTEN;
  const ordered = [...less.filter((name) => rest.includes(name)), ...rest.filter((name) => !less.includes(name))];
  return [SKILL, { ...USE_TOOL, members: ordered.map((name) => [name, name] as const) }];
}

/** One tool behind an entry costs a round trip and saves little: from two up. */
const FOLD_FROM = 2;

const heldOf = (entry: Entry, names: readonly string[]) => entry.members.filter(([, tool]) => names.includes(tool));

/** Whether these tools are sent as this entry. Never onto the name of a tool the agent holds. */
function folds(entry: Entry, held: readonly Held[], compact: Folded): boolean {
  const names = nameOf(held);
  const mcp = entry.name === USE_TOOL.name ? mcpBehind(held, compact).length : 0;
  return heldOf(entry, names).length + mcp >= FOLD_FROM && !names.includes(entry.name);
}

/** The entry a tool is sent behind in this toolset, with the value that names it there. */
function entryOf(tool: string, held: readonly Held[], compact: Folded = false): { entry: Entry; value: string } | undefined {
  const names = nameOf(held);
  if (!names.includes(tool)) return undefined;
  if (mcpBehind(held, compact).some((one) => one.name === tool)) return folds(USE_TOOL, held, compact) ? { entry: USE_TOOL, value: tool } : undefined;
  for (const entry of entriesFor(held, compact)) {
    const value = entry.members.find(([, name]) => name === tool)?.[0];
    if (value !== undefined && folds(entry, held, compact)) return { entry, value };
  }
  return undefined;
}

/**
 * How a tool is called as the model is sent it: its own name, or the entry and the value that names it where it is one
 * of the folded ones. For every sentence that tells a model which tool to reach for.
 */
export function asCalled(name: string, held: readonly Held[], compact: Folded = false): string {
  const folded = entryOf(name, held, compact);
  return folded ? `${folded.entry.name}\` with ${folded.entry.key} \`${folded.value}` : name;
}

/**
 * A folded tool's own words with the other folded tools named as the model can call them. A skill tool is named
 * wherever its name stands, between backticks or not (its own backticks go with it: the words that replace it carry
 * theirs); one of the rest only between backticks, since `session` and `persona` are also words.
 */
function inWords(text: string, held: readonly Held[], compact: Folded = false): string {
  const skills = text.replace(/`skill_([a-z]+)`|\bskill_([a-z]+)\b/g, (whole, ticked?: string, bare?: string) => {
    const action = ticked ?? bare;
    return entryOf(`skill_${action}`, held, compact) ? `\`${SKILL.name}\` (action \`${action}\`)` : whole;
  });
  return skills.replace(/`([a-z_]+)`/g, (whole, name: string) => {
    const folded = entryOf(name, held, compact);
    return folded && folded.entry.name === USE_TOOL.name ? `\`${USE_TOOL.name}\` (${USE_TOOL.key} \`${name}\`)` : whole;
  });
}

const firstSentence = (text: string): string => text.split(/(?<=\.)\s/)[0] ?? text;

/**
 * A call by a name a tool no longer has, answered with how it is made now: the tool that does its work, named as this
 * model is sent it. Null for a name that was never retired, and where the agent does not hold the tool it became:
 * "use `nouride`" to an agent without it sends the call back by another wrong name.
 */
export function retiredToolAnswer(name: string, held: readonly Held[], compact: Folded = false): string | null {
  const retired = RETIRED_TOOLS[name];
  if (!retired || !nameOf(held).includes(retired.now)) return null;
  return `\`${name}\` is ${inWords(retired.how, held, compact)} now. Nothing was done: make the call again that way.`;
}

/**
 * What one of the folded tools answered, with the other folded tools named as the model can call them: "write one with
 * skill_write" names a tool it was not sent. Only those tools' own answers: a file an agent reads keeps its words, and
 * so does what an MCP server answered.
 */
export function inFoldedWords(tool: string, text: string, held: readonly Held[], compact: Folded = false): string {
  const folded = entryOf(tool, held, compact);
  return folded?.entry.members.some(([, name]) => name === tool) ? inWords(text, held, compact) : text;
}

/** What the entry says of the MCP tools behind it: one line a server, never a line a tool. */
function serverLines(mcp: readonly Held[]): string[] {
  const counts = new Map<string, number>();
  for (const { origin } of mcp) counts.set(origin!.server, (counts.get(origin!.server) ?? 0) + 1);
  return [...counts].map(([server, count]) => `- ${server}: ${count} tool${count === 1 ? "" : "s"}, found by words`);
}

const FOUND_BY_WORDS = "A server's tools are found by words: call it with `tool` set to what you want done.";

/** What a provider is sent for these tools: the same list, each group of folded tools as its one entry. */
export function foldDefinitions(definitions: ToolDefinition[], compact: Folded = false): ToolDefinition[] {
  const names = nameOf(definitions);
  const folding = entriesFor(definitions, compact).filter((entry) => folds(entry, definitions, compact));
  if (folding.length === 0) return definitions.some((definition) => definition.origin) ? definitions.map(plain) : definitions;
  const of = (tool: string) => definitions.find((definition) => definition.name === tool)!;
  const entries = folding.map((entry): ToolDefinition => {
    const held = heldOf(entry, names);
    const mcp = entry.name === USE_TOOL.name ? mcpBehind(definitions, compact) : [];
    const lines = held.map(([value, tool]) => `- ${value}: ${inWords(firstSentence(of(tool).description), definitions, compact)}`);
    return {
      name: entry.name,
      description: [mcp.length > 0 ? `${entry.intro} ${FOUND_BY_WORDS}` : entry.intro, ...lines, ...serverLines(mcp)].join("\n"),
      parameters: {
        type: "object",
        properties: {
          // Not an enum where a server's tools are behind the entry: that would list every one of them.
          [entry.key]: mcp.length > 0 ? { type: "string", description: "A tool's name, or words for what you want done." } : { type: "string", enum: held.map(([value]) => value) },
          args: { type: "object", description: entry.args },
        },
        required: [entry.key],
      },
    };
  });
  const behind = new Set(folding.flatMap((entry) => [...heldOf(entry, names).map(([, tool]) => tool), ...(entry.name === USE_TOOL.name ? mcpBehind(definitions, compact).map((tool) => tool.name) : [])]));
  return [...definitions.filter((definition) => !behind.has(definition.name)).map(plain), ...entries].sort((a, b) => a.name.localeCompare(b.name));
}

/** A definition as a provider is sent it: without where it came from. */
function plain(definition: ToolDefinition): ToolDefinition {
  if (!definition.origin) return definition;
  const { origin: _origin, ...rest } = definition;
  return rest;
}

/** The entry this call names, where these tools are sent as it. */
function entryCalled(call: ToolCall, held: readonly Held[], compact: Folded = false): Entry | undefined {
  return entriesFor(held, compact).find((entry) => entry.name === call.name && folds(entry, held, compact));
}

/** The tool an entry's `key` names: one of its own, or an MCP tool behind it by its exact name. */
function namedBy(entry: Entry, held: readonly Held[], which: unknown, compact: Folded): string | undefined {
  const own = heldOf(entry, nameOf(held)).find(([value]) => value === which)?.[1];
  if (own || entry.name !== USE_TOOL.name) return own;
  return mcpBehind(held, compact).find((tool) => tool.name === which)?.name;
}

/**
 * The entry's call as the call of the tool it names, where it carries that tool's arguments: under `args`, or beside
 * the key as a model that skipped the nesting writes them. Any other call is handed back as it is.
 */
export function unfoldCall(call: ToolCall, held: readonly Held[], compact: Folded = false): ToolCall {
  const entry = entryCalled(call, held, compact);
  if (!entry) return call;
  const { [entry.key]: which, args, ...beside } = call.arguments;
  const tool = namedBy(entry, held, which, compact);
  if (!tool) return call;
  const nested = args !== null && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : undefined;
  if (!nested && Object.keys(beside).length === 0) return call;
  return { ...call, name: tool, arguments: nested ?? beside };
}

/**
 * The entry called with the tool's name alone: that tool's description and arguments, as it states them. Called with
 * `use_tool`'s `tool` as anything but the name of a tool behind it, words: the tools those words fit. Null for any
 * other call, which is some tool's to answer.
 */
export function openFolded(call: ToolCall, definitions: ToolDefinition[], compact: Folded = false): ToolResult | null {
  const entry = entryCalled(call, definitions, compact);
  if (!entry) return null;
  const held = heldOf(entry, nameOf(definitions));
  const mcp = entry.name === USE_TOOL.name ? mcpBehind(definitions, compact) : [];
  const values = held.map(([value]) => value).join(", ");
  // Arguments that were not one JSON object: said as that, where "takes an action" would send the same call back.
  if (call.argumentsError) {
    return { content: `The arguments of \`${entry.name}\` were not one JSON object (${call.argumentsError.reason}). Send \`${entry.key}\`, ${mcp.length > 0 ? "a tool's name, or words for what you want done" : `one of ${values}`}, and \`args\` as an object.`, isError: true };
  }
  const tool = namedBy(entry, definitions, call.arguments[entry.key], compact);
  if (!tool && entry.name === USE_TOOL.name) {
    const of = (name: string) => definitions.find((definition) => definition.name === name)!;
    const behind: Behind[] = [
      ...held.map(([, name]) => ({ name, description: of(name).description })),
      ...mcp.map(({ name, origin }) => ({ name, description: of(name).description, server: origin!.server })),
    ];
    return foundByWords(entry.name, entry.key, call.arguments[entry.key], behind);
  }
  if (!tool) {
    return { content: `\`${entry.name}\` takes ${entry.article} \`${entry.key}\`, one of: ${values}. Call it with the ${entry.key} alone to read what it takes.`, isError: true };
  }
  const definition = definitions.find((one) => one.name === tool)!;
  // An MCP server's words are its own: no tool name in them is rewritten.
  const say = (text: string) => (definition.origin ? text : inWords(text, definitions, compact));
  return {
    content: [
      `\`${entry.name}\` with ${entry.key} \`${String(call.arguments[entry.key])}\`. Nothing was done yet: call it again with \`args\`.`,
      "",
      say(definition.description),
      "",
      "`args`:",
      say(JSON.stringify(definition.parameters)),
    ].join("\n"),
    isError: false,
  };
}
