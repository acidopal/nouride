/**
 * The order agents are listed in, wherever they are listed: the orchestrator first, then those pinned, in the order
 * they were put in, then the rest A to Z by the name a person reads.
 *
 * Every list had an order of its own: the office seated the agents made first, a picker listed them as their folders
 * sort, a prompt by id. An agent a person works with every day sat wherever its id fell, and past the office's seats
 * the one wanted was not there at all.
 *
 * Pins are an account's own: they order the lists that account looks at, and nobody else's. What no account looks at
 * (a prompt, what a command prints, the daemon's own walks over its agents) has nothing pinned: the orchestrator, then
 * A to Z, the same for everybody.
 *
 * At most `PINS_MAX` are pinned: with the orchestrator they are the twelve the office has seats for, so the pinned are
 * who sits there.
 */

export const PINS_MAX = 11;
/** How many agents the office seats: the orchestrator and as many as may be pinned beside it. */
export const OFFICE_SEATS = PINS_MAX + 1;

interface Listed {
  config: { id: string; displayName: string };
}

/** Where each account's pins are kept, in their order (`AgentPinStore`). */
export interface AgentPins {
  /** What this account pinned, in its order: an agent that is gone or did not load among them. */
  of(account: string): readonly string[];
  /** Pins `ids` for this account, in that order, in place of what it had pinned. */
  save(account: string, ids: readonly string[]): void;
  /** Lets go of every account's pins of agents that are not among `ids`. */
  keepOnly(ids: readonly string[]): void;
}

/** `agents` in order: the orchestrator, `pins` in theirs, then the rest A to Z. */
export function inOrder<Agent extends Listed>(agents: readonly Agent[], orchestrator: string | null | undefined, pins: readonly string[] = []): Agent[] {
  const rank = new Map(pins.map((id, at) => [id, at] as const));
  const place = (agent: Agent): number => (agent.config.id === orchestrator ? -1 : (rank.get(agent.config.id) ?? pins.length));
  return [...agents].sort(
    (a, b) => place(a) - place(b) || a.config.displayName.localeCompare(b.config.displayName, "en", { sensitivity: "base" }) || a.config.id.localeCompare(b.config.id),
  );
}

/** Why `ids` cannot be what an account has pinned, or null. `has` says whether there is an agent of that id. */
export function pinsRefused(ids: readonly string[], orchestrator: string | null | undefined, has: (id: string) => boolean): string | null {
  if (new Set(ids).size !== ids.length) return "an agent is pinned once";
  const unknown = ids.find((id) => !has(id));
  if (unknown !== undefined) return `no agent "${unknown}"`;
  if (orchestrator && ids.includes(orchestrator)) return `${orchestrator} is the orchestrator: it is first whatever is pinned`;
  if (ids.length > PINS_MAX) return `at most ${PINS_MAX} agents are pinned`;
  return null;
}
