/**
 * An artifact open to be looked at: beside its chat (`mode: "beside"`, in the Chats page's pane from a laptop's width
 * up, whose bar holds its buttons), or full screen on its own address (`"full"`), edge to edge, with the chat of the
 * conversation it came from over it, for whoever may write.
 *
 * What its page is drawn as is the daemon's to say (`/artifacts/about`: an HTML page, markdown, a table, a PDF, a
 * picture, a video, a sound), never read from its name here, and so are the pages of its artifact, which its bar steps
 * through. An HTML page is `ArtifactHtml`, a running page in a frame; any other is `ArtifactShown`. Until the daemon
 * has said, nothing of the page is asked for: an HTML page's ids are a write to its file, not sent for a PDF. A page it
 * does not tell of (deleted, moved, not this person's) is said to be so, and nothing else of it is asked for: drawn as
 * an HTML page instead, that page's own reading of the same answer on mount made it pending again, and the two took
 * turns, dozens of times a second.
 */

import { useQuery } from "@tanstack/react-query";
import { FileX } from "lucide-react";
import { api, ApiError } from "@/commons/lib/api";
import { EmptyState, ErrorNote } from "@/commons/components/ui/ui";
import { ArtifactHtml } from "./ArtifactHtml";
import { ArtifactShell } from "./ArtifactShell";
import { ArtifactShown } from "./ArtifactShown";
import { folderName, type ArtifactAt } from "./beside";

export function ArtifactView({ at, mode, from, agentName }: { at: ArtifactAt; mode: "beside" | "full"; from?: string; agentName?: string }) {
  const about = useQuery({ queryKey: ["artifact-about", at.agentId, at.path], queryFn: () => api.artifactAbout(at.agentId, at.path), retry: false });
  if (about.isPending) {
    return (
      <ArtifactShell at={at} mode={mode} from={from} title={folderName(at.path)} who={agentName ?? at.agentId} working={false} changedAt={null} actions={{}} pages={[]}>
        <span className="loading loading-spinner loading-sm m-auto" data-artifact-opening />
      </ArtifactShell>
    );
  }
  if (about.isError) return <NotThere at={at} mode={mode} from={from} who={agentName ?? at.agentId} error={about.error} onAgain={() => void about.refetch()} />;
  const kind = about.data.kind;
  const pages = about.data.pages.map((one) => one.path);
  if (kind === "html") return <ArtifactHtml at={at} mode={mode} from={from} agentName={agentName} pages={pages} />;
  return <ArtifactShown at={at} kind={kind} mode={mode} from={from} agentName={agentName} pages={pages} />;
}

/** A page the daemon does not tell of: its words, once, and Try again where it was not a plain "not there". */
function NotThere({ at, mode, from, who, error, onAgain }: { at: ArtifactAt; mode: "beside" | "full"; from?: string | undefined; who: string; error: unknown; onAgain: () => void }) {
  const gone = error instanceof ApiError && error.status === 404;
  return (
    <ArtifactShell at={at} mode={mode} from={from} title={folderName(at.path)} who={who} working={false} changedAt={null} actions={{}} pages={[]}>
      <div className="m-auto w-full max-w-md px-3" data-artifact-gone={gone ? "gone" : "failed"}>
        {gone ? (
          <EmptyState icon={FileX} title={(error as ApiError).message} description={`Deleted or moved out of ${who}'s folder.`} />
        ) : (
          <div className="space-y-3 py-8">
            <ErrorNote error={error} />
            <button type="button" className="btn btn-ghost btn-sm rounded-lg" onClick={onAgain}>
              Try again
            </button>
          </div>
        )}
      </div>
    </ArtifactShell>
  );
}
