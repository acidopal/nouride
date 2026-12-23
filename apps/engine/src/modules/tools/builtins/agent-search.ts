/**
 * `agent_search`: find another agent of this daemon by its name, its id or what it is for.
 *
 * An agent's prompt names a dozen agents at most, or the ones of its room, and says how many more there are. On a box
 * with many agents the rest were listed by id alone, then not at all, and an agent asked to hand work to one it was not
 * told of answered that no such agent existed. This is how it finds that one: a few words in, one agent a line out,
 * with the id `ask_agent` takes.
 *
 * It reads what the prompt's own list reads (`peersFrom`: who can be asked now, the orchestrator and then A to Z, each
 * with its name and what its IDENTITY.md says it is for) and adds what each is doing now. It changes nothing and starts
 * nothing, so nobody is asked before it runs.
 */

import { given } from "@/modules/tools/arguments.ts";
import type { Tool, ToolContext, ToolResult } from "@nouride/shared";
import { foundByWords } from "./agent-words.ts";

export interface AgentSearchOptions {
  /** Who can be asked right now, the orchestrator and then A to Z, without the caller (`peersFrom`). */
  peers: (callerId: string) => string[];
  /** Agent id to its line: its display name, then what it is for (`describePeers`). Absent: ids alone. */
  about?: (ids: string[]) => Record<string, string>;
  /** What an agent is doing now, in a few words (`describeStatus`). Absent: nothing is said of it. */
  status?: (id: string) => string;
}

/** As many as one answer lists: a query that fits more is narrowed, and the answer says how many it left out. */
export const SEARCH_LINES = 20;

/** The agents a query finds by their id, their name or what they are for, in the order given (`foundByWords`). */
export function agentsFound(query: string, ids: readonly string[], about: Record<string, string>): string[] {
  return foundByWords(query, ids, (id) => `${id} ${about[id] ?? ""}`);
}

/**
 * Where the words find nobody the others are listed all the same. They may be right and in another language than the
 * headlines are, which no rule on words finds and a model reads at once; told to call again with no query, it answered
 * the person that there was no such agent.
 */
function search(options: AgentSearchOptions, args: Record<string, unknown>, ctx: ToolContext): ToolResult {
  const query = given(args.query) ? String(args.query).trim() : "";
  const ids = options.peers(ctx.agentId);
  if (ids.length === 0) return { content: "There is no other agent on this daemon to find.", isError: false };
  const about = options.about?.(ids) ?? {};
  const found = agentsFound(query, ids, about);
  const nobody = found.length === 0;
  const line = (id: string) => {
    const status = options.status?.(id);
    return `- ${id}: ${about[id] ?? id}${status ? ` [${status}]` : ""}`;
  };
  const shown = nobody ? ids : found;
  const listed = shown.slice(0, SEARCH_LINES);
  const left = shown.length - listed.length;
  const each = "each by its id, its name, what it is for and, in brackets, what it is doing now:";
  return {
    content: [
      nobody
        ? `No agent's id, name or purpose holds "${query}". The others are, ${each}`
        : `${found.length} of ${ids.length} other agents${query ? ` for "${query}"` : ""}, ${each}`,
      ...listed.map(line),
      ...(left > 0 ? [`${left} more are not listed: ${nobody ? "search again in other words, or another language" : "narrow the query"}.`] : []),
      "Ask one with `ask_agent` by its id.",
    ].join("\n"),
    isError: false,
  };
}

export function createAgentSearchTool(options: AgentSearchOptions): Tool {
  return {
    // It reads who is here and what each is doing: nothing a person would be asked about.
    requiresApproval: false,
    parallelSafe: true,
    definition: {
      name: "agent_search",
      description:
        "Find another agent on this daemon by its name, its id or what it is for. OTHER AGENTS names only some of them and says how many there are: the others are found here. " +
        "It answers one agent a line: its id, its name, what it is for and what it is doing now. Ask the one whose work it is with `ask_agent`, by its id.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Words of a name, an id or what the agent is for, e.g. `infra` or `writes docs`. Leave it out to list every agent." },
        },
      },
    },
    execute: async (args, ctx) => search(options, args, ctx),
  };
}
