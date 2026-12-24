/**
 * One piece of work in the list: whose it is and when, what it is called, and what came of it in a line, with how it
 * stands where that is not simply done. The whole row opens it.
 */

import { Link } from "@tanstack/react-router";
import type { BackgroundJob } from "@nouride/wire";
import { Lit } from "@/commons/components/ui/Lit";
import { ENTER, type Motion } from "@/commons/hooks/use-motion-list";
import { ago } from "@/commons/lib/format";
import { jobTitle } from "@/commons/lib/job-words";
import { cn } from "@/commons/lib/utils";
import { clockWhen } from "@/commons/lib/when";
import type { RowLink } from "../hooks/use-open-job";
import { lineOf, placedAt, stateOf } from "../lib/job";
import { HandedOver, JobBadge, JobFace, type FaceOf } from "./JobParts";

/** `motion`: how the list draws it (`useMotionList`). `changed`: it stands otherwise than when the list last drew it, so it is lit. */
export function JobRow({ job, open, link, faceOf, now, motion = "", changed }: { job: BackgroundJob; open: boolean; link: RowLink; faceOf: FaceOf; now: number; motion?: Motion; changed: boolean }) {
  const state = stateOf(job);
  return (
    <Link
      {...link}
      data-job={job.id}
      aria-current={open ? "true" : undefined}
      className={cn(
        "relative flex w-full items-start gap-3 rounded-2xl px-3 py-3.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-secondary/60 sm:gap-3.5 sm:px-3.5",
        open ? "bg-base-content/[0.1]" : "hover:bg-base-content/[0.04]",
        motion,
      )}
    >
      <Lit state={state} arrived={motion === ENTER || changed} />
      <JobFace job={job} faceOf={faceOf} />
      <span className="min-w-0 flex-1 leading-normal">
        <span className="flex justify-between gap-2.5 text-[13px]">
          <span className="min-w-0 font-bold">
            <HandedOver job={job} faceOf={faceOf} />
          </span>
          <span className="shrink-0 whitespace-nowrap text-base-content/65">{job.status === "running" ? ago(job.startedAt, now) : clockWhen(placedAt(job), now)}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 text-[15px] leading-[1.35] font-bold [overflow-wrap:anywhere]">{jobTitle(job)}</span>
        <span className="mt-[3px] line-clamp-2 text-sm leading-normal text-base-content/65 [overflow-wrap:anywhere]">{lineOf(job)}</span>
        {state === "done" ? null : <JobBadge job={job} className="mt-2" />}
      </span>
    </Link>
  );
}
