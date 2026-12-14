import { createFileRoute } from "@tanstack/react-router";
import AgentBrainPage from "@/modules/agents/brain.page";

export const Route = createFileRoute("/agents/$agentId/brain")({ component: RouteComponent });

function RouteComponent() {
  const { agentId } = Route.useParams();
  return <AgentBrainPage agentId={agentId} />;
}
