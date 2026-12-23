/**
 * An agent's side jobs that cannot be answered, on its own page: the calls Nouride makes around its turns (the quick
 * reply to a message sent while it works, an image read, a skill learned, a side question, a conversation's name),
 * where one failed for a reason that will not pass by itself: a credential refused, a model its provider no longer
 * serves.
 *
 * Each of those was a line in the journal and nothing else: a person read the fixed "Got it" under every message sent
 * to a working agent and never learned why no line in the agent's own words followed. The daemon reads them back from
 * its own log (`modules/llm/side-trouble.ts`) and answers them on `/status` beside the install's own helper trouble,
 * which the Memory settings say. One entry a job, however many messages met it.
 */

import { Link } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";
import type { HelperTrouble, SideJob } from "@nouride/wire";
import { ago } from "@/commons/lib/format";

const WHAT: Record<SideJob, string> = {
  "steering reply": "The quick reply to a message sent while it works",
  image: "Reading an image",
  learning: "Learning a skill",
  "side question": "A side question (/btw)",
  name: "Naming a conversation or a background job",
};

const isSideJob = (job: string): job is SideJob => job in WHAT;

/** `details`: the provider's own words under each, which are an admin's to read. */
export function SideJobTrouble({ agentId, helpers, details }: { agentId: string; helpers: readonly HelperTrouble[] | undefined; details: boolean }) {
  const mine = (helpers ?? []).filter((trouble) => trouble.agentId === agentId);
  if (mine.length === 0) return null;
  return (
    <div role="alert" className="alert alert-warning bg-warning/10 border border-warning/30 text-warning rounded-xl p-3 text-xs items-start" data-side-job-trouble>
      <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0 space-y-2">
        <ul className="space-y-2">
          {mine.map((trouble) => (
            <li key={trouble.job} data-side-job={trouble.job}>
              <span>
                {isSideJob(trouble.job) ? WHAT[trouble.job] : trouble.job} could not be answered {trouble.count} time(s) in the last 24 hours, most recently {ago(trouble.at)}, on {trouble.model}.
              </span>
              {details && trouble.last ? <span className="block font-mono opacity-80 break-words">{trouble.last}</span> : null}
            </li>
          ))}
        </ul>
        <p className="opacity-80">
          That model will not answer until something is changed: check it on the <Link to="/models" className="link">Models</Link> page. This clears when the job is next answered, at the latest 24 hours after its last failure.
        </p>
      </div>
    </div>
  );
}
