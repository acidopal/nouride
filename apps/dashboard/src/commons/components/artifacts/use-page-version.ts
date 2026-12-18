/**
 * The bytes of a page open in `ArtifactView`: its title and hash (`/artifacts/about`, read every few seconds, in Edit
 * too), the ids given first for whoever may edit an HTML page's elements, and which version of the page is shown, counted up when the
 * file changes, with when, so a change asked for in the chat or from the page is seen without a reload. The person's
 * own Save changes the file too: its hash is told here (`took`) and is no change of the agent's.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";

/** How often an open page asks whether its file changed. */
export const CHANGED_MS = 3_000;

export function usePageVersion({ agentId, path, giveIds, signingIn, saving, onError }: { agentId: string; path: string; /** An HTML page open to someone who may edit it. */ giveIds: boolean; signingIn: boolean; saving: boolean; onError: (err: unknown) => void }) {
  const [ready, setReady] = useState(false);
  const about = useQuery({ queryKey: ["artifact-about", agentId, path], queryFn: () => api.artifactAbout(agentId, path), retry: false, refetchInterval: CHANGED_MS });
  const seen = useRef<string | null>(null);
  /** The hash the person's own save left. */
  const mine = useRef<string | null>(null);
  const [version, setVersion] = useState(0);
  const [changedAt, setChangedAt] = useState<number | null>(null);

  // Loaded again when its bytes change. Not while a save is on its way: read then, its bytes are not yet known as the
  // person's, and the page loaded once more after every Save and said the agent changed it.
  useEffect(() => {
    const now = about.data?.sha256;
    if (!now || saving || !ready) return;
    if (seen.current !== null && seen.current !== now && now !== mine.current) {
      mine.current = null;
      setVersion((was) => was + 1);
      setChangedAt(Date.now());
    }
    seen.current = now;
  }, [about.data?.sha256, saving, ready]);

  /** The page as the person's save left it, by the hash the save answered. */
  const took = useCallback((sha256: string) => {
    mine.current = sha256;
  }, []);

  // Ids first, by a POST, for whoever may edit; a viewer sees the page as it is. The bytes are then read again for
  // what counts as unchanged: the ids are a write of their own, and a hash cached from the view before (beside, then
  // full screen) is older still. Counted from either, the page loaded once more and said "changed just now" on open.
  useEffect(() => {
    if (signingIn) return;
    let gone = false;
    const begin = async () => {
      if (giveIds) await api.artifactIds({ agent: agentId, path }).catch(onError);
      const now = await about.refetch();
      if (gone) return;
      seen.current = now.data?.sha256 ?? null;
      setReady(true);
    };
    void begin();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `about` and `onError` are new each render, the same query and setter
  }, [agentId, path, giveIds, signingIn]);

  return { about: about.data, ready, version, changedAt, took };
}
