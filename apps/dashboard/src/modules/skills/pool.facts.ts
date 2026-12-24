/**
 * What is true of a skill of the pool, read from the daemon's list of it: whether it is live, whether Nouride ships it,
 * which agents' ticks a row counts and who is given it. The rows (`pool.list.tsx`), the page's tabs and the questions
 * asked before a switch all go by these, so a count and the question about it cannot say two things.
 */

import type { CatalogSkill } from "@nouride/wire";

/** How often a skill was read, and how often since learning last changed it: whether what was written into it is used. */
export const readsSaid = (reads: number, sinceChange: number): string =>
  `read ${reads === 1 ? "once" : `${reads} times`}${sinceChange < reads ? `, ${sinceChange === 0 ? "not yet" : sinceChange === 1 ? "once" : `${sinceChange} times`} since it was changed` : ""}`;

/**
 * Whether some agent is given the skill now, by the daemon's word (`offered`): an agent's own switch on is not enough
 * where the skill is off for every agent, the agent is turned off, or a coding CLI lacks a tool it needs. The rest are
 * listed apart, under Off, so the pool's live list is what the agents are actually carrying.
 */
export const skillIsLive = (skill: CatalogSkill): boolean => skill.agents.some((agent) => agent.offered);

/**
 * Whether Nouride ships it: a built-in, or the pool's own skill of a built-in's name, which is used in its place. With
 * the first alone, one that somebody changed a copy of would be missing from the list of what Nouride ships.
 */
export const skillIsShipped = (skill: CatalogSkill): boolean => skill.scope === "builtin" || skill.replacesBuiltin === true;

/**
 * An agent's tick on a row: its own switch on, with every tool the skill needs. A row's count is its ticks, and the
 * question on the way back on names the same agents. Counted by the switch alone, a row read "7/7 on" beside three
 * agents marked as not given it.
 */
export const ticked = (agent: CatalogSkill["agents"][number]): boolean => agent.enabled && agent.missingTools.length === 0 && !(agent.notForCli && agent.notForCli.length > 0);

/** How many agents are given the skill now, by the daemon's word: what switching it off or deleting it takes from. */
export const givenTo = (skill: CatalogSkill): number => skill.agents.filter((agent) => agent.offered).length;
