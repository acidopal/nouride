/**
 * What a conversation or a mission of one agent can be answered with: the models to offer and the levels its effort
 * can be set to. A coding CLI's agent offers the models and the levels its CLI listed (`/chat/choices`); an agent on a
 * model offers its provider's own list (`/chat/models`), asked for only once a picker needs it, and every level.
 *
 * One read for every place that picks a model and an effort for an agent's work: a mission's page, the form that makes
 * a mission. Each had its own two queries, and the second copy listed a provider's models for a coding CLI's agent.
 */

import { useQuery } from "@tanstack/react-query";
import type { ChatChoices } from "@nouride/wire";
import { api } from "@/commons/lib/api";
import { chatModels } from "@/commons/lib/model-kind";

export interface ModelChoices {
  /** The daemon's answer, absent until it lands. */
  view: ChatChoices | undefined;
  cli: ChatChoices["cli"];
  /** The models to suggest, by the value each is picked with. */
  models: string[];
  /** A coding CLI's own name for a model it offers. */
  named: (value: string) => string | undefined;
  /** The levels to offer; none until the answer lands. */
  efforts: string[];
  loading: boolean;
}

export function useModelChoices(agentId: string, ask: { /** Ask the daemon at all: an agent is known, and something on the page reads the answer. */ enabled: boolean; /** A picker is open: an agent on a model has its provider's list read too. */ listed: boolean }): ModelChoices {
  const choices = useQuery({ queryKey: ["chat-choices", `agent:${agentId}`], queryFn: () => api.chatChoices({ agent: agentId }), enabled: ask.enabled && agentId !== "", retry: false, staleTime: 30_000 });
  const cli = choices.data?.cli;
  const listed = useQuery({ queryKey: ["chat-models", agentId], queryFn: () => api.chatModels(agentId), enabled: ask.listed && agentId !== "" && choices.data !== undefined && !cli, staleTime: 5 * 60 * 1000, retry: false });
  return {
    view: choices.data,
    cli,
    models: cli ? cli.models.map((entry) => entry.value) : chatModels(listed.data?.models ?? []),
    named: (value) => cli?.models.find((entry) => entry.value === value)?.name,
    // An answer that is not the picker's (a proxy's page) has no list: read as one, it took the page down with it.
    efforts: Array.isArray(choices.data?.efforts) ? choices.data.efforts : [],
    loading: choices.isLoading || listed.isLoading,
  };
}
