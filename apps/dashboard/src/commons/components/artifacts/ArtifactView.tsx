/**
 * An artifact open to be looked at: beside its chat (`mode: "beside"`, in the Chats page's pane from a laptop's width
 * up, whose bar holds its buttons), or full screen on its own address (`"full"`), edge to edge, with the chat of the
 * conversation it came from over it, for whoever may write.
 *
 * What its page is drawn as is the daemon's to say (`/artifacts/about`: an HTML page, markdown, a table, a PDF, a
 * picture, a video, a sound), never read from its name here, and so are the pages of its artifact, which its bar steps
 * through. An HTML page is `ArtifactHtml`, a running page in a frame; any other is `ArtifactShown`. Until the daemon
 * has said, nothing of the page is asked for: an HTML page's ids are a write to its file, not sent for a PDF.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";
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
  // A page the daemon does not tell of (not there, not this person's) is opened as an HTML page is, which says why.
  const kind = about.data?.kind ?? "html";
  const pages = about.data?.pages.map((one) => one.path) ?? [at.path];
  if (kind === "html") return <ArtifactHtml at={at} mode={mode} from={from} agentName={agentName} pages={pages} />;
  return <ArtifactShown at={at} kind={kind} mode={mode} from={from} agentName={agentName} pages={pages} />;
}
