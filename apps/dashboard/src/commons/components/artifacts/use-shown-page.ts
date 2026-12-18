/**
 * What a page that is not HTML is drawn from (`ArtifactShown`): which version of its file is shown, counted up when
 * the agent writes it again (`usePageVersion`); the address that gives the file itself, for its picture, its player,
 * its reader and its Download; and, for a page of words (markdown, a table), its own text.
 *
 * A markdown page's text is also a person's to change: Edit begins a draft of the text as it was read, with the hash
 * of those bytes, and Save sends both, so a write of the agent's in between is kept and the save refused. A draft is
 * never replaced by what the agent wrote meanwhile (`behind` says it did): the person's words stay theirs to copy.
 */

import { useState } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";
import { useToast } from "@/commons/components/ui/toast";
import { usePageVersion } from "./use-page-version";

interface Draft {
  text: string;
  /** The text the draft began from, and the hash of the file that held it. */
  from: string;
  sha256: string;
}

export function useShownPage({ agentId, path, words, onError }: { agentId: string; path: string; /** Drawn from its text. */ words: boolean; onError: (error: unknown) => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useMutation({
    mutationFn: (mine: Draft) => api.saveArtifactText({ agent: agentId, path, text: mine.text, sha256: mine.sha256 }),
    onSuccess: async (done) => {
      took(done.sha256);
      await read.refetch();
      setDraft(null);
      onError(null);
      toast.success(done.plain);
    },
    onError,
  });
  const { about, ready, version, changedAt, took } = usePageVersion({ agentId, path, giveIds: false, signingIn: false, saving: save.isPending, onError });
  // An address is for one load of the file: asked again when the file changes, never taken from an earlier visit's cache.
  const view = useQuery({ queryKey: ["artifact-view", agentId, path, "", version], queryFn: () => api.artifactView({ agent: agentId, path }), enabled: ready, retry: false, staleTime: Number.POSITIVE_INFINITY, gcTime: 0, placeholderData: keepPreviousData });
  const read = useQuery({ queryKey: ["artifact-text", agentId, path, version], queryFn: () => api.artifactText(agentId, path), enabled: ready && words, retry: false, gcTime: 0, placeholderData: keepPreviousData });
  return {
    about,
    version,
    changedAt,
    src: view.data?.src ?? null,
    text: read.data ?? null,
    /** Why the file or its text is not shown. */
    failed: view.error ?? read.error,
    draft: draft
      ? {
          text: draft.text,
          changed: draft.text !== draft.from,
          /** The agent wrote the page since the draft began. */
          behind: read.data !== undefined && read.data.sha256 !== draft.sha256,
          saving: save.isPending,
          type: (text: string) => setDraft({ ...draft, text }),
          save: () => save.mutate(draft),
          end: () => setDraft(null),
        }
      : null,
    /** Edit: a draft of the text as it is shown now. */
    begin: () => (read.data ? setDraft({ text: read.data.text, from: read.data.text, sha256: read.data.sha256 }) : undefined),
  };
}
