/**
 * What answers an agent, said in one line at the top of its Brain tab, with the way to change it for an
 * admin (`ChangeAnsweredBy.tsx`). Its model and its effort are changed on the tab itself, as they were.
 */

import { useState } from "react";
import { Cpu, Terminal } from "lucide-react";
import type { AgentSummary } from "@nouride/wire";
import { Leaving } from "@/commons/components/ui/OverPage";
import { Card } from "@/commons/components/ui/ui";
import { answeredByWords, ChangeAnsweredBy } from "./ChangeAnsweredBy";

export function AnsweredByCard({ agent, admin }: { agent: AgentSummary; admin: boolean }) {
  const [changing, setChanging] = useState(false);
  return (
    <Card title="Answered by" description="What answers this agent's messages: a coding app on a subscription, or a model.">
      <div className="flex flex-wrap items-center gap-3" data-answered-by>
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          {agent.external ? <Terminal size={15} aria-hidden="true" /> : <Cpu size={15} aria-hidden="true" />}
          <span className="truncate">{answeredByWords(agent)}</span>
        </span>
        {admin ? (
          <button type="button" className="btn btn-sm ml-auto rounded-xl" onClick={() => setChanging(true)}>
            Change
          </button>
        ) : null}
      </div>
      <Leaving value={changing && agent}>{(now) => <ChangeAnsweredBy agent={now} onClose={() => setChanging(false)} />}</Leaving>
    </Card>
  );
}
