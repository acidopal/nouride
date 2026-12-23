/**
 * The list of Helpers: what is at work now, then each day's, a card of rows to a day.
 *
 * Drawn from what the daemon sent rather than from what the search leaves (`shown`): one that begins or ends moves in
 * the list and is lit, one that is only hidden by a word typed moves nothing.
 */

import { useEffect, useRef, type ReactNode } from "react";
import type { BackgroundJob } from "@nouride/wire";
import { useMotionList } from "@/commons/hooks/use-motion-list";
import type { RowLink } from "../hooks/use-open-job";
import { byDay, stateOf, type JobState } from "../lib/job";
import type { FaceOf } from "./JobParts";
import { JobRow } from "./JobRow";

export function JobList({
  jobs,
  shown,
  openId,
  linkTo,
  faceOf,
  now,
  empty,
}: {
  jobs: readonly BackgroundJob[];
  shown: (job: BackgroundJob) => boolean;
  openId: string | undefined;
  linkTo: (id: string) => RowLink;
  faceOf: FaceOf;
  now: number;
  /** What stands here with nothing to list. */
  empty: ReactNode;
}) {
  const rows = useMotionList(jobs, (job) => job.id, { shown });
  // How each stood when it was last drawn: one that ended moves from Now to its day, where its row is a new one.
  const stood = useRef(new Map<string, JobState>());
  useEffect(() => {
    stood.current = new Map(jobs.map((job) => [job.id, stateOf(job)] as const));
  }, [jobs]);
  if (rows.length === 0) return empty;
  return byDay(rows, (row) => row.item, now).map(({ heading, rows: day }) => (
    <section key={heading} aria-label={heading} className="[&+&]:mt-5">
      <h2 className="mb-2 ml-1 font-sans text-[13px] leading-normal font-bold tracking-normal text-base-content/65">{heading}</h2>
      <div className="shadow-soft-long space-y-0.5 rounded-[22px] border border-base-content/[0.08] bg-base-100 p-1.5">
        {day.map(({ key, item, motion }) => {
          const before = stood.current.get(key);
          return <JobRow key={key} job={item} open={key === openId} link={linkTo(key)} faceOf={faceOf} now={now} motion={motion} changed={before !== undefined && before !== stateOf(item)} />;
        })}
      </div>
    </section>
  ));
}
