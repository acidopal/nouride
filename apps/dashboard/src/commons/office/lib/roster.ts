/**
 * Who is in this office: at most `IN_OFFICE` agents, the first as the daemon lists them for the account that looks (the
 * orchestrator, at the desk at the front, the agents it pinned in their order, then the others A to Z), and the rest
 * counted as in another office. Twelve fit three to a row in four rows besides the orchestrator's, the whole
 * office on a laptop's screen with every name readable; more made the page scroll and the names crowd. A number of
 * ours, not a setting, and as many as may be pinned beside the orchestrator. Pure: agents in, who is here and who is
 * away out.
 */

export const IN_OFFICE = 12;

export function roster<Agent extends { id: string }>(agents: readonly Agent[], orchestrator: string | null, room = IN_OFFICE): { here: Agent[]; away: Agent[] } {
  // First whatever the list says: an older daemon lists its agents as it loaded them.
  const lead = agents.find((agent) => agent.id === orchestrator);
  const rest = agents.filter((agent) => agent !== lead);
  const here = [...(lead ? [lead] : []), ...rest].slice(0, room);
  return { here, away: rest.filter((agent) => !here.includes(agent)) };
}
