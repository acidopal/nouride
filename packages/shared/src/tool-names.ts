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
}

export const RETIRED_TOOLS: Readonly<Record<string, RetiredTool>> = {
  multi_edit: { now: "edit", how: "`edit` with `edits`" },
  memory_recent: { now: "memory_search", how: "`memory_search`" },
  task_plan: { now: "plan", how: "`plan`" },
};
