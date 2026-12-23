/**
 * The one order a box lists its agents in, wherever it lists them: the orchestrator first, then the agents somebody
 * pinned, in the order they were put in, then the rest A to Z by the name a person reads.
 *
 * Every list had an order of its own: the office seated the agents made first, a picker listed them as their folders
 * sort, a prompt by id. An agent a person works with every day sat wherever its id fell, and past the office's seats
 * the one wanted was not there at all. What is pinned is kept by whoever holds the registry, so it is the same on
 * every screen and through a restart.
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

export class AgentOrder {
  private pinned: string[];

  constructor(
    private readonly kept: { load(): readonly string[]; save(ids: readonly string[]): void } | undefined,
    private readonly orchestrator: () => string | null | undefined,
  ) {
    this.pinned = [...new Set(kept?.load() ?? [])];
  }

  /** The pinned among the agents there are, in their order. Never the orchestrator: it is first whatever is pinned. */
  pins(has: (id: string) => boolean): string[] {
    const lead = this.orchestrator();
    return this.pinned.filter((id) => id !== lead && has(id));
  }

  /** `agents` in the box's order. */
  of<Agent extends Listed>(agents: readonly Agent[]): Agent[] {
    const lead = this.orchestrator();
    const rank = new Map(this.pinned.map((id, at) => [id, at] as const));
    const place = (agent: Agent): number => (agent.config.id === lead ? -1 : (rank.get(agent.config.id) ?? this.pinned.length));
    return [...agents].sort(
      (a, b) => place(a) - place(b) || a.config.displayName.localeCompare(b.config.displayName, "en", { sensitivity: "base" }) || a.config.id.localeCompare(b.config.id),
    );
  }

  /** Pins `ids`, in that order, in place of what was pinned; or why they cannot be, with nothing changed. */
  set(ids: readonly string[], has: (id: string) => boolean): string | null {
    const lead = this.orchestrator();
    if (new Set(ids).size !== ids.length) return "an agent is pinned once";
    const unknown = ids.find((id) => !has(id));
    if (unknown !== undefined) return `no agent "${unknown}"`;
    if (lead && ids.includes(lead)) return `${lead} is the orchestrator: it is first whatever is pinned`;
    if (ids.length > PINS_MAX) return `at most ${PINS_MAX} agents are pinned`;
    this.pinned = [...ids];
    this.kept?.save(this.pinned);
    return null;
  }

  /** Lets go of the pins of agents that are gone: `stays` says which are still there. */
  forget(stays: (id: string) => boolean): void {
    const left = this.pinned.filter(stays);
    if (left.length === this.pinned.length) return;
    this.pinned = left;
    this.kept?.save(left);
  }
}
