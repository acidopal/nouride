/**
 * How it went: what the helper or the asked agent did, a line each in a person's words (`lib/steps.ts`), its mark and
 * how long it took. A line opens to what its log holds of it.
 */

import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import type { JobStep } from "@nouride/wire";
import { artifactOfPage, folderName } from "@/commons/components/artifacts/beside";
import { lasted } from "@/commons/lib/format";
import { saidSteps, type SaidStep } from "../lib/steps";
import { PRINTED } from "./JobAnswer";
import { StepMark } from "./JobParts";

/** The newest are what is asked about, while it runs and after: more than this many steps open on their last ones. */
const SHOWN = 10;

function Step({ step }: { step: SaidStep }) {
  const pages = [...new Set(step.pages)].flatMap((page) => artifactOfPage(page) ?? []);
  return (
    <li>
      <details className="group/step">
        <summary className="-mx-2 flex min-h-[2.875rem] list-none items-center gap-3 rounded-xl px-2 outline-none hover:bg-base-content/[0.04] focus-visible:ring-2 focus-visible:ring-secondary/60 [&::-webkit-details-marker]:hidden">
          <StepMark state={step.state} />
          <span className="min-w-0 flex-1 py-1 text-[15px] leading-snug font-semibold [overflow-wrap:anywhere]">{step.words}</span>
          <span className="shrink-0 text-sm whitespace-nowrap text-base-content/65">{step.ms === null ? (step.state === "now" ? "now" : "") : lasted(step.ms)}</span>
          <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-base-content/65 transition-transform group-open/step:rotate-180" />
        </summary>
        <div className="mt-0.5 mb-2.5 ml-[1.875rem] space-y-2">
          <pre className={PRINTED}>{step.lines.join("\n")}</pre>
          {pages.map((at) => (
            <Link key={`${at.agentId}/${at.path}`} to="/artifacts/$agentId/$" params={{ agentId: at.agentId, _splat: at.path }} className="inline-flex min-h-11 items-center text-sm font-bold text-secondary hover:underline">
              Open {folderName(at.path)}
            </Link>
          ))}
        </div>
      </details>
    </li>
  );
}

export function JobSteps({ steps, running }: { steps: readonly JobStep[]; running: boolean }) {
  const [all, setAll] = useState(false);
  const said = saidSteps(steps, running);
  if (said.length === 0) return null;
  // A step or two over is simply shown.
  const before = all || said.length <= SHOWN + 2 ? 0 : said.length - SHOWN;
  return (
    <section className="mt-[1.625rem]">
      <h3 className="mb-2 text-[17px] leading-normal">How it went</h3>
      {before > 0 ? (
        <button type="button" className="mb-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-secondary hover:underline" onClick={() => setAll(true)}>
          Show the {before} steps before these
        </button>
      ) : null}
      <ol>
        {said.slice(before).map((step) => (
          <Step key={step.key} step={step} />
        ))}
      </ol>
    </section>
  );
}
