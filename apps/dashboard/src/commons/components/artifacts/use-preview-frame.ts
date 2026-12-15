/**
 * Where Preview's frame loads an artifact's page from (`ArtifactView`): an address the daemon gives this page, asked
 * with the person's session (`POST /artifacts/view`). The frame itself holds no cookie of the dashboard's
 * (`credentialless`), so it could not ask: it is given only the address, which answers by itself for as long as the
 * person may open the page. Asked again when the page's file changes, so the frame loads the new bytes from an address
 * that is certain to stand; the page shown stays until the new address is there.
 */

import { useEffect, useRef } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";

export function usePreviewFrame({ agentId, path, channel, version, enabled, onError }: { agentId: string; path: string; channel: string; version: number; enabled: boolean; onError: (error: unknown) => void }): string | null {
  const query = useQuery({
    queryKey: ["artifact-view", agentId, path, channel, version],
    queryFn: () => api.artifactView({ agent: agentId, path, channel }),
    enabled,
    retry: false,
    // An address is for one load of the page: never taken from an earlier visit's cache.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    placeholderData: keepPreviousData,
  });
  const failed = useRef(onError);
  failed.current = onError;
  useEffect(() => {
    if (query.error) failed.current(query.error);
  }, [query.error]);
  return query.data?.src ?? null;
}
