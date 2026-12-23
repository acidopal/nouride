/**
 * The Agents page's two lists, from what `/status` says: the orchestrator and the agents this account pinned in their
 * order, and the others A to Z by the name a person reads. The daemon answers an account with its agents in this order
 * already; the page works it out again from who is pinned, so a pin or a drag is drawn where it lands before the daemon
 * has answered. Chats' list keeps the same agents first.
 */

interface Listed {
  id: string;
  displayName: string;
}

/** A to Z by the name a person reads, then by id: the order the daemon lists the agents nobody pinned in. */
const byName = (a: Listed, b: Listed): number => a.displayName.localeCompare(b.displayName, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id);

export function pinSections<Agent extends Listed>(agents: readonly Agent[], orchestrator: string | null, pins: readonly string[]): { lead: Agent | undefined; pinned: Agent[]; others: Agent[] } {
  const lead = agents.find((agent) => agent.id === orchestrator);
  const pinned = pins.flatMap((id) => agents.filter((agent) => agent.id === id && agent !== lead));
  const others = agents.filter((agent) => agent !== lead && !pinned.includes(agent)).sort(byName);
  return { lead, pinned, others };
}

/** `agents` as the daemon lists them once `pins` are the pinned: what the office and the pickers draw until it has answered. */
export function listedWith<Agent extends Listed>(agents: readonly Agent[], orchestrator: string | null, pins: readonly string[]): Agent[] {
  const { lead, pinned, others } = pinSections(agents, orchestrator, pins);
  return [...(lead ? [lead] : []), ...pinned, ...others];
}

/**
 * `items` as `order` lists the agent of each, and one it does not list after them, as it came. For a list of agents
 * that came from somewhere other than `/status` (who holds a skill, who uses a server).
 */
export function inOrderOf<T>(items: readonly T[], idOf: (item: T) => string, order: readonly string[]): T[] {
  const place = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((a, b) => (place.get(idOf(a)) ?? order.length) - (place.get(idOf(b)) ?? order.length));
}

/** `ids` with the one at `from` put at `to`. */
export function moved(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const [id] = next.splice(from, 1);
  if (id !== undefined) next.splice(to, 0, id);
  return next;
}
