/**
 * The guest links of an artifact's page (`GET /artifacts/shares`): what a new link would carry and the links that are
 * live now. The dashboard counts nothing but the links in the answer.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";
import { ApiError } from "@/commons/lib/api.client";

/** `version` is the page's own: a page the agent rewrote reads again what a copy of it would carry. */
export function useShares(agentId: string, path: string, version: string | number = 0) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["artifact-shares", agentId, path, version],
    queryFn: () => api.artifactShares(agentId, path),
    retry: false,
  });
  return {
    data: query.data ?? null,
    /** The live links: what the bar's Share counts. 0 reads as plain "Share". */
    live: query.data?.links.length ?? 0,
    loading: query.isPending,
    failed: query.error instanceof ApiError ? query.error.message : query.isError ? "The links of this artifact could not be read." : null,
    /** Reads again, for every reader of this page's links (the bar's count too), after one is made or revoked or a read failed. */
    reload: () => client.invalidateQueries({ queryKey: ["artifact-shares", agentId, path] }),
  };
}
