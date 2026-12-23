/**
 * A list narrowed to one agent's rows: the agent picker beside the list's search, with every agent as its first row.
 * Missions, Jobs and Access each drew their own dropdown of ids, one of them with a crown typed into the name: here
 * each agent has its face and its name, the orchestrator is said as one, and a name can be typed.
 */

import { useAgentPicks } from "@/commons/hooks/use-agent-picks";
import { cn } from "@/commons/lib/utils";
import { AgentSelect } from "./AgentSelect";

export function AgentFilter({
  agents,
  value,
  onChange,
  every = "Every agent",
  className,
}: {
  /** The agents the list can be narrowed to, by id, in the order to offer them. */
  agents: readonly string[];
  /** The agent the list is narrowed to; absent for every agent. */
  value: string | undefined;
  onChange: (next: string | undefined) => void;
  /** The first row's words. */
  every?: string;
  /** The button's size and look where the bar it stands in is taller than a small field. */
  className?: string;
}) {
  const { pickOf } = useAgentPicks();
  // The agent the address names where the list does not hold it, so the filter never shows a choice it does not have.
  const ids = value && !agents.includes(value) ? [...agents, value] : agents;
  return <AgentSelect small label="Agent" every={every} picks={ids.map(pickOf)} value={value ?? ""} onChange={(next) => onChange(next || undefined)} width={224} className={cn("max-w-full", className)} />;
}
