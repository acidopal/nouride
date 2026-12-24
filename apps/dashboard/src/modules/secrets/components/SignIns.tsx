/**
 * Sign-ins: the sites agents are signed in to in a browser, each account with the agents that have it, and Remove for
 * each of those.
 *
 * An agent gets another's sign-in only by a copy a person allowed, so this is where that is seen and taken back. What
 * Remove cannot do is said before it is pressed: a copy deleted here is one fewer, and only the site itself is sure to
 * end a sign-in.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Globe, Trash2 } from "lucide-react";
import type { AgentSignIn } from "@nouride/wire";
import { api } from "@/commons/lib/api";
import { dayOf } from "@/commons/lib/when";
import { useAgentFaces } from "@/commons/hooks/use-agent-face";
import { AgentAvatar } from "@/commons/components/agents/AgentAvatar";
import { useAgentOrder } from "@/commons/components/agents/AgentName";
import { useConfirm } from "@/commons/components/ui/confirm";
import { ListCard } from "@/commons/components/ui/ListCard";
import { ErrorNote } from "@/commons/components/ui/ui";

/** One account at a site, and the agents signed in as it. */
interface SiteAccount {
  site: string;
  account: string;
  agents: AgentSignIn[];
}

/** Whether two are the same account at the same site, whichever agent has it and wherever. */
const sameAccount = (a: AgentSignIn, b: AgentSignIn) => a.site === b.site && a.account === b.account;

/**
 * Each site and account once, by the site and then the account; its agents in the order the list has them, each once: one
 * that has it in two browsers, by the newest. Pure.
 */
function bySiteAccount(signIns: readonly AgentSignIn[]): SiteAccount[] {
  const groups = new Map<string, SiteAccount>();
  for (const one of signIns) {
    const key = JSON.stringify([one.site, one.account]);
    const group = groups.get(key) ?? { site: one.site, account: one.account, agents: [] };
    const other = group.agents.findIndex((had) => had.agentId === one.agentId);
    if (other < 0) group.agents.push(one);
    else if ((one.signedInAt ?? 0) > (group.agents[other]!.signedInAt ?? 0)) group.agents[other] = one;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.site.localeCompare(b.site) || a.account.localeCompare(b.account));
}

/** "Nouva", "Nouva and Nexa", "Nouva, Nexa and Nash". Pure. */
function listed(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * What removing one does, said before it is done: what goes with it, since a browser holds every sign-in made in it, who
 * stays signed in, and what it cannot do. Pure.
 */
function removalWords(one: AgentSignIn, all: readonly AgentSignIn[], nameOf: (agentId: string) => string): string[] {
  const name = nameOf(one.agentId);
  const others = [...new Set(all.filter((other) => sameAccount(other, one) && other.agentId !== one.agentId).map((other) => nameOf(other.agentId)))];
  const its = all.filter((other) => other.agentId === one.agentId);
  const places = its.filter((other) => sameAccount(other, one)).map((other) => other.place);
  const along = [...new Set(its.filter((other) => places.includes(other.place) && !sameAccount(other, one)).map((other) => `${other.site} (${other.account})`))];
  return [
    `${places.length > 1 ? `Each copy ${name} has is` : `${name}'s copy is`} deleted, and a browser it has open on it is closed. ${others.length > 0 ? `${listed(others)} ${others.length === 1 ? "stays" : "stay"} signed in.` : "No other agent has it: somebody signs in again to get it back."}`,
    ...(along.length > 0 ? [`${name} keeps its sign-in to ${listed(along)} in that same browser: that goes too.`] : []),
    `Only signing out at ${one.site} itself is sure to end a sign-in, and that signs every agent out. The site may also end one by itself; one new sign-in then serves every agent that has it.`,
  ];
}

export function SignIns({ signIns, admin }: { signIns: readonly AgentSignIn[]; admin: boolean }) {
  const queryClient = useQueryClient();
  const faceOf = useAgentFaces();
  const { ask, dialog } = useConfirm();
  const ordered = useAgentOrder(signIns, (one) => one.agentId);
  const accounts = bySiteAccount(ordered);
  const remove = useMutation({
    mutationFn: (one: AgentSignIn) => api.signInRemove(one),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["sign-ins"] }),
  });

  const removeAsked = async (one: AgentSignIn) => {
    const words = removalWords(one, ordered, (id) => faceOf(id).name);
    const body = words.map((line) => (
      <span key={line} className="mb-2 block last:mb-0">
        {line}
      </span>
    ));
    if (await ask({ title: `Remove ${faceOf(one.agentId).name}'s sign-in to ${one.site}?`, body, confirmLabel: "Remove" })) remove.mutate(one);
  };

  return (
    <ListCard title="Sign-ins" description="The sites your agents are signed in to. Each agent has a copy of its own, and gets one from another only when you allow it." maxHeight="max-h-96">
      <div className="space-y-2">
        <ErrorNote error={remove.error} />
        <ul className="space-y-2">
          {accounts.map(({ site, account, agents }) => (
            <li key={`${site} ${account}`} className="rounded-xl border border-base-300/60 bg-base-200/30 p-3" data-sign-in={site}>
              <p className="flex items-center gap-3">
                <Globe size={15} className="shrink-0 text-base-content/40" aria-hidden="true" />
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm [overflow-wrap:anywhere]">
                  <span className="font-medium">{site}</span>
                  <span className="text-base-content/65">{account}</span>
                </span>
              </p>
              <ul className="mt-1 ps-7" aria-label={`Agents signed in to ${site} as ${account}`}>
                {agents.map((one) => {
                  const face = faceOf(one.agentId);
                  const going = remove.isPending && remove.variables === one;
                  return (
                    <li key={one.agentId} className="flex min-h-11 items-center gap-2.5 sm:min-h-9" data-sign-in-agent={one.agentId}>
                      {face.look ? <AgentAvatar look={face.look} name="" size="xxs" /> : null}
                      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="min-w-0 truncate">{face.name}</span>
                        <span className="text-xs text-base-content/65">{one.signedInAt === null ? "on its way, once a browser open on it is closed" : `signed in ${dayOf(one.signedInAt)}`}</span>
                      </span>
                      {admin ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs min-h-11 shrink-0 gap-1.5 rounded-lg text-error hover:bg-error/10 sm:min-h-6"
                          aria-label={`Remove ${face.name}'s sign-in to ${site} as ${account}`}
                          disabled={remove.isPending}
                          onClick={() => void removeAsked(one)}
                        >
                          <Trash2 size={13} aria-hidden="true" /> {going ? "Removing…" : "Remove"}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      </div>
      {dialog}
    </ListCard>
  );
}
