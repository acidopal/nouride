/**
 * Where the artifact's frame loads from (`ArtifactView`): Edit's address while editing; else Preview's, an address the
 * daemon gives this page, asked with the person's session (`POST /artifacts/view`). The frame itself holds no cookie
 * of the dashboard's (`credentialless`), so it could not ask: it is given only the address, which answers by itself for
 * as long as the person may open the page. Asked again when the page's file changes, so the frame loads the new bytes
 * from an address that is certain to stand, and when the person reloads it; the page shown stays until the new address
 * is there. Back from Edit on another page of the folder it is that page's address that is asked for, and nothing is
 * loaded until it is there: the address held is the first page's, which would be drawn for a moment in its place.
 *
 * The bar's Reload: in Preview a new address, so the page's scripts start over; in Edit the page is opened again the
 * way an agent's change opens it, by Preview, whose scripts draw it. With words not saved it waits, saying why.
 */

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";
import type { BarActions } from "./ArtifactBar";

type Editing = { channel: string | null; editSrc: string | null; previewAt: string; previewChannel: string; reopen: () => Promise<void> };

export function usePreviewFrame({ agentId, editing, version, unsaved, enabled, onError }: { agentId: string; editing: Editing; version: number; unsaved: boolean; enabled: boolean; onError: (error: unknown) => void }): { src: string | null; reload: BarActions["reload"] } {
  const [again, setAgain] = useState(0);
  const { previewAt: path, previewChannel: channel } = editing;
  const query = useQuery({
    queryKey: ["artifact-view", agentId, path, channel, version, again],
    queryFn: () => api.artifactView({ agent: agentId, path, channel }),
    enabled,
    retry: false,
    // An address is for one load of the page: never taken from an earlier visit's cache.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    placeholderData: (held, before) => (before?.queryKey[2] === path ? held : undefined),
  });
  const failed = useRef(onError);
  failed.current = onError;
  useEffect(() => {
    if (query.error) failed.current(query.error);
  }, [query.error]);
  const reload = unsaved
    ? { onPress: () => {}, off: "Save or discard your changes first." }
    : { onPress: () => (editing.channel ? void editing.reopen() : setAgain((was) => was + 1)) };
  return { src: editing.editSrc ?? query.data?.src ?? null, reload };
}
