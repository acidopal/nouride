/**
 * An artifact a reply's steps made or changed, as a card under the reply: a small page for a picture, its title, made
 * or changed and when, and Open. The daemon's, from the step that wrote it (`tool_done.page`), whatever the agent said:
 * an agent that could not give a link still made the page, and the chat had no way to it.
 *
 * Where the page's skill drew a picture of it (`preview.png` beside it), the card shows that picture over its line, in
 * a box of one shape whatever the picture's, so the chat does not move when it loads; a press on it opens the page as
 * Open does. A picture that does not load leaves the card as it is without one.
 *
 * Open shows it beside the chat on the Chats page from a laptop's width up (`OpenPaneContext`), else full screen
 * on its own address with the conversation it came from.
 */

import { useContext, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/commons/lib/api";
import { ApiError } from "@/commons/lib/api.client";
import { artifactPicture } from "@/commons/lib/api.artifacts";
import { ago } from "@/commons/lib/format";
import type { PageWritten } from "@/commons/lib/conversation-artifacts";
import { OpenPaneContext } from "@/commons/components/pane/open";
import { ARTIFACT_KIND, artifactId, folderName, type ArtifactAt } from "./beside";

const OPEN = "btn btn-sm min-h-11 shrink-0 rounded-full border-0 bg-secondary/10 px-4 text-secondary hover:bg-secondary/20 sm:min-h-9";

/** A page, drawn small: a bar over three lines, the last in the accent of a button. */
export function PageMark() {
  return (
    <span aria-hidden="true" className="flex h-11 w-14 shrink-0 flex-col overflow-hidden rounded-lg border border-base-content/10 bg-base-200">
      <span className="h-2 bg-base-content/25" />
      <span className="flex flex-1 flex-col justify-center gap-1 px-2">
        <span className="h-1 w-8 rounded-full bg-base-content/30" />
        <span className="h-1 w-6 rounded-full bg-base-content/30" />
        <span className="h-1 w-7 rounded-full bg-primary/70" />
      </span>
    </span>
  );
}

/** The picture as a way to the page for a pointer: Open is the one for the keyboard and a screen reader. */
function Opens({ at, sessionId, className, children }: { at: ArtifactAt; sessionId?: string; className: string; children: ReactNode }) {
  const openBeside = useContext(OpenPaneContext);
  return openBeside ? (
    <button type="button" tabIndex={-1} aria-hidden="true" className={className} onClick={() => openBeside({ kind: ARTIFACT_KIND, id: artifactId(at) })} data-artifact-picture>
      {children}
    </button>
  ) : (
    <Link to="/artifacts/$agentId/$" params={{ agentId: at.agentId, _splat: at.path }} search={sessionId ? { from: sessionId } : {}} tabIndex={-1} aria-hidden="true" className={className} data-artifact-picture>
      {children}
    </Link>
  );
}

/** Open: the page beside the chat where the page has room for it, else full screen on its own address. */
export function OpenArtifact({ at, sessionId, onOpen }: { at: ArtifactAt; sessionId?: string | undefined; /** Called as it is pressed: a list closes. */ onOpen?: () => void }) {
  const openBeside = useContext(OpenPaneContext);
  return openBeside ? (
    <button type="button" className={OPEN} onClick={() => { onOpen?.(); openBeside({ kind: ARTIFACT_KIND, id: artifactId(at) }); }} data-artifact-open>
      Open
    </button>
  ) : (
    <Link to="/artifacts/$agentId/$" params={{ agentId: at.agentId, _splat: at.path }} search={sessionId ? { from: sessionId } : {}} className={OPEN} onClick={onOpen} data-artifact-open>
      Open
    </Link>
  );
}

export function ArtifactCard({ at, how, when, sessionId }: { at: ArtifactAt; how: PageWritten; /** When its turn wrote it. */ when: number; sessionId?: string }) {
  const about = useQuery({ queryKey: ["artifact-about", at.agentId, at.path], queryFn: () => api.artifactAbout(at.agentId, at.path), retry: false, staleTime: 30_000 });
  const [unloaded, setUnloaded] = useState<string | null>(null);
  const title = about.data?.title ?? folderName(at.path);
  const line = `${how} ${ago(when)}`;
  const picture = about.data?.picture && about.data.picture !== unloaded ? about.data.picture : null;
  return (
    <div className="w-full min-w-0 max-w-md overflow-hidden rounded-2xl border border-base-content/[0.12] bg-base-100" data-artifact-card={at.path}>
      {picture && (
        <Opens at={at} sessionId={sessionId} className="block aspect-[16/10] w-full cursor-pointer border-b border-base-content/[0.08] bg-base-200">
          <img src={artifactPicture(at.agentId, at.path, picture)} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain" onError={() => setUnloaded(picture)} />
        </Opens>
      )}
      <div className="flex min-w-0 items-center gap-3 px-3 py-2.5">
        {!picture && <PageMark />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-base-content">{title}</span>
          <span className="block truncate text-xs text-base-content/65">{about.isError ? (about.error instanceof ApiError && about.error.status === 404 ? "Not there any more" : "Could not be opened") : line}</span>
        </span>
        <OpenArtifact at={at} sessionId={sessionId} />
      </div>
    </div>
  );
}
