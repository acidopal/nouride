/**
 * Who does a new mission, and what it works on: its agent, picked by face and name, and a model and an effort for this
 * mission alone, picked as a chat's and a mission's page pick theirs (`ModelEffort`), from what that agent's provider
 * or coding CLI offers. Left alone, it takes its agent's stronger model and that model's effort.
 */

import type { AgentSummary } from "@nouride/wire";
import { AgentSelect } from "@/commons/components/agents/AgentSelect";
import { ModelEffort } from "@/commons/components/models/ModelEffort";
import { Field } from "@/commons/components/ui/ui";
import { useAgentPicks } from "@/commons/hooks/use-agent-picks";
import { useModelChoices } from "@/commons/hooks/use-model-choices";

/** The agents a mission can be given to: the ones switched on. */
export const switchedOn = (agent: Pick<AgentSummary, "enabled">) => agent.enabled;

export interface Worker {
  agent: string;
  /** A model's name, or empty for the one it takes by itself. */
  model: string;
  /** A level, or empty for the effort it takes by itself. */
  effort: string;
}

export function MissionWorker({ worker, onChange }: { worker: Worker; onChange: (next: Worker) => void }) {
  const { picks } = useAgentPicks(switchedOn);
  const choices = useModelChoices(worker.agent, { enabled: true, listed: true });
  const cli = choices.cli;
  const name = picks.find((pick) => pick.value === worker.agent)?.name ?? worker.agent;
  return (
    <div className="min-w-0 space-y-4" data-mission-worker>
      <Field label="Agent">
        {/* Another agent's models and levels are its own: a pick made for the one before is not carried over. */}
        <AgentSelect label="Agent" picks={picks} value={worker.agent} placeholder={worker.agent} onChange={(agent) => onChange({ agent, model: "", effort: "" })} />
      </Field>
      {choices.view ? (
        <ModelEffort
          label="Model"
          hint={cli ? `One ${cli.name} offers. Empty: ${name}'s stronger model.` : `One from the list, or a name typed. Empty: ${name}'s stronger model.`}
          model={{ value: worker.model, onChange: (model) => onChange({ ...worker, model }), options: choices.models, describe: choices.named, loading: choices.loading, placeholder: `${name}'s stronger model` }}
          effort={{ value: worker.effort, onChange: (effort) => onChange({ ...worker, effort }), levels: choices.efforts, follow: "Its own", hint: "How long the model thinks before it answers. Its own: its stronger model's effort." }}
        />
      ) : null}
    </div>
  );
}
