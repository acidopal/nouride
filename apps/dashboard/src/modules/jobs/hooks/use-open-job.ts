/**
 * Which piece of work is open, and how a row opens another.
 *
 * The address says it once a person has opened one (`/jobs/<id>`), so it can be linked to and gone back to. With none
 * in it, a page with room for two columns opens the newest that ended, for what came of it, or the first at work where
 * none has; and keeps that one while the list is asked again: another that ends goes above it, and what is being read
 * stays. One that is listed no more (another tab, a word typed) gives way in the same way.
 *
 * Beside the list a row takes the place of the one that is open: the same page at another address, with the list where
 * it is scrolled to and Back leading out of Helpers. Where the open one stands in the list's place it is a page of its
 * own, and Back is the list, at the depth it was left.
 */

import { useCallback, useEffect, useState } from "react";
import { useNavigate, useRouter, useRouterState, type HistoryState } from "@tanstack/react-router";
import type { BackgroundJob } from "@nouride/wire";
import type { JobsSearch } from "../lib/job";

/** What a link to one carries. */
export interface RowLink {
  to: "/jobs/$jobId";
  params: { jobId: string };
  search: JobsSearch;
  replace: boolean;
  state: HistoryState;
}

export interface OpenJob {
  id: string | undefined;
  linkTo: (id: string) => RowLink;
  /** Its own address, where the page opened it by itself: what is said to an agent from here names what is on screen. */
  settle: () => void;
  /** Back to the list, from one that stands in its place. */
  toList: () => void;
}

/** `listed`: what the list shows, in its order. */
export function useOpenJob({ jobId, beside, listed, search }: { jobId: string | undefined; beside: boolean; listed: readonly BackgroundJob[]; search: JobsSearch }): OpenJob {
  const navigate = useNavigate();
  const router = useRouter();
  const fromList = useRouterState({ select: (s) => s.location.state.fromList === true });
  const [kept, setKept] = useState<string | undefined>(undefined);
  const byItself = listed.find((job) => job.id === kept) ?? listed.find((job) => job.status !== "running") ?? listed[0];
  const id = jobId ?? (beside ? byItself?.id : undefined);
  useEffect(() => setKept(id), [id]);

  const linkTo = useCallback(
    (to: string): RowLink => ({ to: "/jobs/$jobId", params: { jobId: to }, search, replace: beside, state: beside ? { inPlace: true } : { fromList: true } }),
    [beside, search],
  );
  return {
    id,
    linkTo,
    settle: () => {
      if (id !== undefined && jobId === undefined) void navigate(linkTo(id));
    },
    toList: () => {
      if (fromList) router.history.back();
      else void navigate({ to: "/jobs", search });
    },
  };
}
