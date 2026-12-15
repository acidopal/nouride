/**
 * The sources of an artifact's page (`GET /artifacts/sources`): the data files and the calculations its agent wrote
 * down beside it, and what is wrong in them, in words. The dashboard computes nothing from them. A page that names no
 * sources is a 404 and is `null` here, not an empty list: nothing is drawn for it.
 */

import { useQuery } from "@tanstack/react-query";
import type { ArtifactSources } from "@nouride/wire";
import { api } from "@/commons/lib/api";
import { ApiError } from "@/commons/lib/api.client";

/** `version` is the page's own (it changes when its file does): a page the agent rewrote reads its sources again. */
export function useSources(agentId: string, path: string, version: string | number = 0) {
  const query = useQuery({
    queryKey: ["artifact-sources", agentId, path, version],
    queryFn: async (): Promise<ArtifactSources | null> => {
      try {
        return await api.artifactSources(agentId, path);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    retry: false,
  });
  const data = query.data ?? null;
  return {
    data,
    /** The data files named: what the bar's Sources shows. 0 where the page names none. */
    count: data?.files.length ?? 0,
    /** A `sources.json` is there, whatever is wrong in it: a wrong one is said, so its entry is drawn though it counts none. */
    present: data !== null,
    problems: data?.problems ?? [],
    loading: query.isPending,
    failed: query.error instanceof ApiError ? query.error.message : query.isError ? "Sources could not be read." : null,
  };
}
