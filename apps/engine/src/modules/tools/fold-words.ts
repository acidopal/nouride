/**
 * `use_tool` answering words: which of the tools behind it a few words are about (`tools/fold.ts`).
 *
 * An MCP server's tools are behind the entry without a line each, so a model that does not know a tool's name asks
 * for it in words. A word is a hit when it is a whole word of a tool's name or description, or the start of one of at
 * least three letters ("sched" finds `schedule`); a hit in the name weighs three times one in the description.
 */

import type { ToolResult } from "@nouride/shared";

/** A tool behind the entry, as the search reads it. `server` is set for an MCP tool. */
export interface Behind {
  name: string;
  description: string;
  server?: string;
}

const MOST = 5;
const IN_NAME = 3;
const SKIPPED = new Set(["a", "an", "the", "to", "of", "for", "in", "on", "and", "or", "my", "me", "it", "is", "with", "do"]);

const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** How well these words fit one tool: 0 for none. */
function score(asked: readonly string[], tool: Behind): number {
  const inName = wordsOf(tool.name);
  const inDescription = wordsOf(tool.description);
  const hit = (words: readonly string[], word: string) => words.some((one) => one === word || (word.length >= 3 && one.startsWith(word)));
  return asked.reduce((sum, word) => sum + (hit(inName, word) ? IN_NAME : 0) + (hit(inDescription, word) ? 1 : 0), 0);
}

/** A tool's first sentence as its own server wrote it, not the line that says where it comes from. */
function summary(description: string): string {
  const lines = description.split("\n").filter((line) => !line.startsWith("[external tool from"));
  const text = lines.join(" ").trim();
  const first = text.split(/(?<=\.)\s/)[0] ?? text;
  return first.length > 200 ? `${first.slice(0, 197)}...` : first;
}

/** The servers and the built-in tools behind the entry, said as what it holds. */
function holds(behind: readonly Behind[]): string {
  const servers = new Map<string, number>();
  for (const tool of behind) if (tool.server) servers.set(tool.server, (servers.get(tool.server) ?? 0) + 1);
  const own = behind.filter((tool) => !tool.server).map((tool) => tool.name);
  return [
    ...(own.length > 0 ? [`the tools ${own.join(", ")}`] : []),
    ...[...servers].map(([server, count]) => `the server ${server} (${count} tool${count === 1 ? "" : "s"})`),
  ].join(" and ");
}

/** What the entry answers to a `tool` that is not the name of a tool behind it. */
export function foundByWords(entry: string, key: string, asked: unknown, behind: readonly Behind[]): ToolResult {
  const text = typeof asked === "string" ? asked.trim() : "";
  const words = wordsOf(text).filter((word) => !SKIPPED.has(word));
  const hits = behind
    .map((tool) => ({ tool, score: score(words, tool) }))
    .filter((one) => one.score > 0)
    .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .slice(0, MOST);
  if (hits.length === 0) {
    const said = text ? `Nothing behind \`${entry}\` matches "${text}".` : `\`${entry}\` needs a \`${key}\`: the name of a tool behind it, or words for what you want done.`;
    return { content: `${said} It holds ${holds(behind)}. Call it again with other words, or with a name.`, isError: true };
  }
  return {
    content: [
      `No tool behind \`${entry}\` is named "${text}". These match those words:`,
      ...hits.map(({ tool }) => `- ${tool.name}: ${summary(tool.description)}`),
      `Call \`${entry}\` again with \`${key}\` set to one of those names to read what it takes.`,
    ].join("\n"),
    isError: false,
  };
}
