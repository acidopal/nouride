/**
 * Tools that are called by another name now.
 *
 * Tools that said the same thing twice became one, and a tool that repeated a `nouride` command is used through it. No
 * old name is an alias: a call by one is answered with how it is made now (`retiredToolAnswer`), and a pack's list that
 * names one is refused naming the new one (`@nouride/persona`).
 */

export interface RetiredTool {
  /** The tool that does its work now. */
  now: string;
  /** How its call is made now: the words after "is". Tools are named between backticks. */
  how: string;
  /** The command of `now` it is, where the tool went and its work is that command: no name takes its place in a list. */
  command?: string;
}

export const RETIRED_TOOLS: Readonly<Record<string, RetiredTool>> = {
  multi_edit: { now: "edit", how: "`edit` with `edits`" },
  memory_search: { now: "memory", how: "`memory` with `query`" },
  memory_read: { now: "memory", how: "`memory` with `id` (or `earlier` for an archived part)" },
  memory_recent: { now: "memory", how: "`memory` with `query`" },
  person_record: { now: "person", how: "`person` with `name`" },
  person_notes: { now: "person", how: "`person` with `note` (no arguments reads their notes)" },
  send_file: { now: "send", how: "`send` with the file and no `to`" },
  send_message: { now: "send", how: "`send` with `to`" },
  session_status: { now: "work", how: "`work` with action `status`" },
  plan: { now: "notes", how: "`notes` with `steps`" },
  task_plan: { now: "notes", how: "`notes` with `steps`" },
  skill_create: { now: "skill_write", how: "`skill_write`" },
  skill_improve: { now: "skill_write", how: "`skill_write` with `why`" },
  update: { now: "nouride", command: "nouride update", how: '`nouride` with args ["update"] (it checks; ["update", "--start", "--then", "<what you check when you are back>"] takes it)' },
  mcp_search: { now: "nouride", command: "nouride mcp search", how: '`nouride` with args ["mcp", "search", "<words>"]' },
  skill_toggle: { now: "nouride", command: "nouride skills", how: '`nouride` with args ["skills", "--all"] (the list; ["skills", "on", "<skill>", "<your agent id>"], or "off", switches one)' },
};

/**
 * The tool a name stands for now: itself, or the tool that took its work over.
 *
 * For a document somebody else writes (a skill's `needs_tools`), which no start rewrites and which would otherwise ask
 * for a tool nobody holds. A list in an agent's own config is never read through this: it is rewritten once, at start.
 */
export function toolNow(name: string): string {
  return RETIRED_TOOLS[name]?.now ?? name;
}
