/**
 * The agents a picker offers, the orchestrator first: each with its name and its face as the Office draws it. One
 * read for every place an agent is picked, so each offers the same agents in the same order under the same names,
 * where a filter listed ids, a form listed ids with a word after one, and a room's form listed names.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AgentSummary } from "@nouride/wire";
import { looksOf } from "@/commons/cat/look";
import type { AgentPick } from "@/commons/components/agents/AgentSelect";
import { api } from "@/commons/lib/api";
import { orchestratorFirst } from "@/commons/lib/agents";

export interface AgentPicks {
  /** Every agent `only` lets through, the orchestrator first and said as one. */
  picks: AgentPick[];
  /** An agent as a picker shows it, also one `only` left out or the daemon no longer has: its id and its initial then. */
  pickOf: (id: string) => AgentPick;
  orchestrator: string | null;
  /** The agents are not read yet: a picker drawn now would say there are none. */
  loading: boolean;
}

export function useAgentPicks(only?: (agent: AgentSummary) => boolean): AgentPicks {
  const status = useQuery({ queryKey: ["status"], queryFn: api.status });
  const agents = status.data?.agents;
  const orchestrator = status.data?.orchestrator ?? null;
  const all = useMemo(() => {
    const looks = looksOf(agents ?? []);
    return orchestratorFirst(agents ?? [], orchestrator).map((agent) => {
      const name = agent.displayName || agent.id;
      return { agent, pick: { value: agent.id, name, about: agent.headline ?? null, look: looks.get(agent.id), ...(agent.id === orchestrator ? { words: `${name} (orchestrator)` } : {}) } satisfies AgentPick };
    });
  }, [agents, orchestrator]);
  const picks = useMemo(() => all.filter(({ agent }) => !only || only(agent)).map(({ pick }) => pick), [all, only]);
  return { picks, pickOf: (id) => all.find(({ pick }) => pick.value === id)?.pick ?? { value: id, name: id, about: null }, orchestrator, loading: status.isPending };
}
