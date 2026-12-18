/**
 * An artifact's page as a kind of the pane (`pane/Pane.tsx`): by its id, the agent and the page's path in its folder.
 * Beside the chat its buttons stand in the pane's bar; where the pane is the whole screen (a phone), it is the
 * artifact's own full screen, with the way back to the conversation.
 */

import { FileQuestion } from "lucide-react";
import { PaneFrame, usePane } from "@/commons/components/pane/Pane";
import { EmptyState } from "@/commons/components/ui/ui";
import { useChatAgents } from "@/commons/hooks/use-chat-agents";
import { ArtifactView } from "./ArtifactView";
import { artifactOfId } from "./beside";

export function ArtifactPane({ id }: { id: string }) {
  const pane = usePane();
  const agents = useChatAgents();
  const at = artifactOfId(id);
  if (!at) {
    return (
      <PaneFrame title="Not an artifact">
        <EmptyState icon={FileQuestion} title="Nothing to show here" description="This address names no page of an agent's." className="py-8" />
      </PaneFrame>
    );
  }
  const agentName = agents.nameOf(at.agentId);
  return <ArtifactView at={at} mode={pane.mode} from={pane.from} {...(agentName ? { agentName } : {})} />;
}
