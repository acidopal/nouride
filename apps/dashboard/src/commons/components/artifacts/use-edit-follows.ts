/**
 * Edit follows the page's file (`ArtifactView`). The page in Edit is a copy made as Edit opened, so what the agent
 * wrote after that was not seen until Edit was closed and opened again. The file's hash is asked every few seconds:
 * once it is no longer the one Edit opened on, the page is made for editing again, at once where nothing is unsaved:
 * through Preview, whose scripts draw it (`reopen` in `use-editing.ts`). With words not saved it waits and says so (`true`): Save and Discard both leave Edit, and
 * Preview shows the page as it is. A save on its way changes the file too, and is the person's own: no line for it.
 */

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";
import { CHANGED_MS } from "./use-page-version";

export function useEditFollows({ agentId, channel, editPage, openedOn, unsaved, saving, reopen }: { agentId: string; channel: string | null; editPage: string | null; openedOn: string | null; unsaved: boolean; saving: boolean; reopen: () => Promise<void> }): boolean {
  // Asked for each load of Edit by itself: a hash kept from the load before is older than the one this load opened on.
  const about = useQuery({ queryKey: ["artifact-about", agentId, editPage, channel], queryFn: () => api.artifactAbout(agentId, editPage ?? ""), enabled: Boolean(channel && editPage), retry: false, gcTime: 0, refetchInterval: CHANGED_MS });
  const now = about.data?.sha256;
  const changed = Boolean(channel && openedOn && now && now !== openedOn);
  const opening = useRef(false);
  useEffect(() => {
    if (!changed || unsaved || opening.current) return;
    opening.current = true;
    void reopen().finally(() => {
      opening.current = false;
    });
  }, [changed, unsaved, reopen]);
  return changed && unsaved && !saving;
}
