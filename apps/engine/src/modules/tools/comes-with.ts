/**
 * The tools an agent holds without its own list naming them, as one table: `resolveToolset` gives a toolset by it,
 * and the Tools tab says it beside the switch. A switch read from another list would say what a toolset does not do:
 * four switches did nothing while another was on, and nothing on the tab said so.
 *
 * Pure.
 */

/**
 * Tools that come with another, for packs written before they existed: every agent on a box has an
 * explicit `[tools] enabled`, so a new tool reaches none of them until each file is edited. The hub
 * tools only search and queue a draft, so an agent trusted to write a skill may look for one.
 */
export const IMPLIED_TOOLS: Readonly<Record<string, readonly string[]>> = {
  skill_write: ["skill_search", "skill_install"],
  // An agent that may use a credential sent in chat may keep one: a new name asks at its level, a replaced one always.
  exec: ["secret_save"],
  // An agent that may put a file in its chat may put a question with buttons there, which asks nobody: it is said
  // where its answer would be.
  send: ["ask_choice"],
  // An agent that may ask another may find it: its prompt names only some of them, and the rest by this.
  ask_agent: ["agent_search"],
};

/**
 * What an agent on a coding CLI holds whatever its pack names. A credential sent in chat is a handle its CLI's own
 * shell is never handed, so keeping it is how its commands come to have it: left to the pack's list, an agent without
 * the tool could only ask the person to send the credential again as a `/secret set` line.
 */
export const CLI_HELD_TOOLS: readonly string[] = ["secret_save"];

/** Each tool that comes with another, to the one it comes with: `IMPLIED_TOOLS` read from its other side. */
export function comesWith(): Record<string, string> {
  return Object.fromEntries(Object.entries(IMPLIED_TOOLS).flatMap(([by, tools]) => tools.map((tool) => [tool, by])));
}
