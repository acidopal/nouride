/**
 * Every agent, and the state each is in: the Office, then the agents as rows, the pinned in their order and the others
 * A to Z (`components/AgentList.tsx`). What is pinned here, and in what order, is the order every list of agents this
 * account sees follows; whoever is signed in pins, unpins and drags for themselves, and each is the whole list sent as
 * it stands after.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Plus, Settings } from "lucide-react";
import { api } from "@/commons/lib/api";
import { isAdmin, useMe } from "@/commons/lib/session";
import { Card, EmptyState, ErrorNote, PageHeader } from "@/commons/components/ui/ui";
import { NewAgentForm } from "./components/NewAgentForm";
import { AgentSheet, PickedAgent } from "./components/AgentRows";
import { AgentsListed } from "./components/AgentsListed";
import { useWide } from "@/commons/hooks/use-wide";
import { ListLoading } from "@/commons/components/ui/Spinner";
import { OfficeView } from "@/commons/office/components/OfficeView";
import { looksOf } from "@/commons/cat/look";
import { PAGE_ASKS } from "@/commons/components/agents/page-asks";

export default function AgentListPage({ asked }: { /** The agent its address names (`?agent=`): shown as one picked in the Office is. */ asked?: string } = {}) {
  // Polled while the page is open, so what each agent is doing stays true; not in a hidden tab.
  const status = useQuery({ queryKey: ["status"], queryFn: api.status, refetchInterval: 10_000 });
  const gateways = useQuery({ queryKey: ["gateways"], queryFn: api.gateways, retry: false });
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  const orchestrator = status.data?.orchestrator ?? null;
  // In this account's order already: the orchestrator, those it pinned, then the rest by name.
  const agents = status.data?.agents ?? [];
  // Making an agent is an admin's, as the daemon's route is: it can be given every tool and a coding CLI.
  const admin = isAdmin(me.data ?? null);

  const platformsOf = (agentId: string) => (gateways.data?.gateways ?? []).filter((gateway) => gateway.agent === agentId).map((gateway) => gateway.platform);
  /**
   * The agent shown, and where: a cat picked in the Office has its card right under the Office, where the press was;
   * a row pressed opens under that row. One at a time: the same agent's actions are never on the page twice.
   */
  const [shown, setShown] = useState<{ agentId: string; at: "office" | "row" } | null>(null);
  // Arrived from a chat's head: that agent is shown as one picked in the Office is, its card under the Office and its
  // cat marked where the Office has room for it. Past the Office's seats it has no cat there, and its card all the
  // same. The address lets go of it at the next pick or close, so the same link opens it again.
  useEffect(() => {
    if (asked) setShown({ agentId: asked, at: "office" });
  }, [asked]);
  const show = (next: { agentId: string; at: "office" | "row" } | null) => {
    setShown(next);
    if (asked) void navigate({ to: "/agents", search: {}, replace: true });
  };
  const pick = (agentId: string | null) => show(agentId ? { agentId, at: "office" } : null);
  const openRow = (agentId: string | null) => show(agentId ? { agentId, at: "row" } : null);
  // On a phone a cat's press and a row's both open the agent's sheet; from a tablet up, where they always did.
  const wide = useWide();
  const picked = wide && shown?.at === "office" ? agents.find((agent) => agent.id === shown.agentId) : undefined;
  const sheetAgent = wide || !shown ? undefined : agents.find((agent) => agent.id === shown.agentId);
  // From every agent: an agent's look is the same here, in the Office and on its Look tab.
  const looks = useMemo(() => looksOf(status.data?.agents ?? []), [status.data]);

  // Only against a list that loaded: with none, every connection would read as belonging to nobody.
  const orphans = (status.data ? (gateways.data?.gateways ?? []) : []).filter(
    (gateway) => !gateway.agent || !agents.some((agent) => agent.id === gateway.agent),
  );

  return (
    <div className="space-y-6 *:animate-fade">
      <PageHeader
        ask={PAGE_ASKS.agents}
        title="Agents"
        description="Each agent has its own personality, AI model, chat connections and tools."
        actions={
          <div className="flex items-center gap-2">
            <Link
              to="/agents/settings"
              className="btn btn-ghost btn-sm gap-2 shadow-xs active:scale-95 transition-all"
            >
              <Settings size={16} /> Settings
            </Link>
            <button
              type="button"
              className="btn btn-primary btn-sm gap-2 shadow-xs active:scale-95 transition-all"
              disabled={!admin}
              onClick={() => setCreating(true)}
            >
              <Plus size={16} /> New Agent
            </button>
          </div>
        }
      />

      {creating && (
        <NewAgentForm
          onClose={() => setCreating(false)}
          onCreated={async (id, external) => {
            setCreating(false);
            await queryClient.invalidateQueries({ queryKey: ["status"] });
            // An agent a coding CLI answers goes to its Brain tab, where it signs in.
            void navigate(external ? { to: "/agents/$agentId/brain", params: { agentId: id } } : { to: "/agents/$agentId", params: { agentId: id } });
          }}
        />
      )}

      {orphans.length > 0 && (
        <div className="alert alert-warning bg-warning/10 border border-warning/30 text-warning rounded-2xl p-4 shadow-xs">
          <AlertTriangle size={18} className="shrink-0" />
          <div className="text-sm">
            <p className="font-semibold">
              {orphans.length} unassigned connection{orphans.length === 1 ? "" : "s"}
            </p>
            <p className="opacity-85 mt-0.5">
              {orphans.map((g) => g.id).join(", ")} have no agent to answer them. Pick one on an agent's Connections tab.
            </p>
          </div>
        </div>
      )}

      {/*
        A failed load says so, and is not drawn as an empty install. During a restart or on a wedged box
        `agents` is [] because nothing arrived, and "No agents configured — create your first" was a claim
        the page could not make, with a button inviting a duplicate.
      */}
      {status.isPending ? (
        <ListLoading shape="cards" />
      ) : status.error && !status.data ? (
        <ErrorNote error={status.error} />
      ) : agents.length === 0 ? (
        <Card>
          <EmptyState
            pose="ready"
            title="No agents yet"
            description="Make your first agent to start talking with it, here or in your chat apps."
            action={
              <button
                type="button"
                className="btn btn-primary btn-sm gap-2 shadow-xs active:scale-95 transition-all"
                disabled={!admin}
                onClick={() => setCreating(true)}
              >
                <Plus size={16} /> New Agent
              </button>
            }
          />
        </Card>
      ) : (
        <>
          {/* The office first: who is doing what, at a glance. Picking a cat shows that agent right under it. */}
          <OfficeView selected={picked ? picked.id : (sheetAgent?.id ?? null)} onSelect={pick} />
          {picked ? <PickedAgent row={{ agent: picked, platforms: platformsOf(picked.id) }} orchestrator={orchestrator} look={looks.get(picked.id)} onClose={() => show(null)} /> : null}
          {status.data ? (
            <AgentsListed
              agents={agents}
              orchestrator={orchestrator}
              pins={status.data.pins}
              looks={looks}
              platformsOf={platformsOf}
              open={shown?.at === "row" ? shown.agentId : null}
              onOpen={openRow}
              sheet={!wide}
            />
          ) : null}
          {wide ? null : (
            <AgentSheet
              row={sheetAgent ? { agent: sheetAgent, platforms: platformsOf(sheetAgent.id) } : undefined}
              orchestrator={orchestrator}
              look={sheetAgent ? looks.get(sheetAgent.id) : undefined}
              onClose={() => show(null)}
            />
          )}
        </>
      )}
    </div>
  );
}
