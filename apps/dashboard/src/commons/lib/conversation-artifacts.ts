/**
 * The artifacts a conversation made or changed, read from where the daemon says it: the finished steps' `page` (the
 * dashboard page of what a call wrote). The cards under a reply, the header's count and its list all read through this
 * one function, so they cannot disagree about what an artifact is.
 *
 * An artifact is its folder, `artifacts/<name>/`: two pages of one folder, and the same page written three times, are
 * one. It stands at the first page of those its newest turn wrote (`firstOf`), and says when that turn was.
 */

import type { ChatTurn, TurnAttachment } from "@nouride/wire";
import { artifactOfPage, type ArtifactAt } from "@/commons/components/artifacts/beside";

/** How its steps wrote it: whole by a write, in place by an edit, or by a command, which says neither. */
export type PageWritten = "Made" | "Changed" | "Written";

export interface MadeArtifact {
  /** Its agent and its folder: what makes two pages one artifact. */
  key: string;
  /** The first page of those its newest turn wrote. */
  at: ArtifactAt;
  /** What the newest turn that wrote it did to it. */
  how: PageWritten;
  /** When that turn ended, else began. */
  when: number;
  /** None of the pages that turn wrote is there any more (`TurnStep.pageGone`): it was removed, and nothing is asked about it. */
  gone: boolean;
}

/** `artifacts/pempek/menu.html` and `artifacts/pempek/index.html` are both `artifacts/pempek`; a page loose in `artifacts/` is itself. */
function folderOf(path: string): string {
  const parts = path.split("/");
  return parts.length > 2 ? parts.slice(0, 2).join("/") : path;
}

export const keyOf = (at: ArtifactAt): string => `${at.agentId}/${folderOf(at.path)}`;

/** What a turn's tools did to a page: a write made it, an edit changed it, and a command (`cat > …`) says neither. */
function written(tools: readonly string[]): PageWritten {
  if (tools.includes("write")) return "Made";
  return tools.some((tool) => tool === "edit" || tool === "multi_edit") ? "Changed" : "Written";
}

/**
 * The page a turn's card stands at, of the pages its steps wrote in one artifact, in the order they wrote them: its
 * `index.html`, else its `index.md`, else the first written. The daemon's rule for the way to it in a chat app
 * (`firstPage`), held here over the steps the dashboard already has: a reply that wrote an index, its notes and a table
 * opened at the table, and the same reply in a chat app at the index.
 */
function firstOf(pages: readonly ArtifactAt[]): ArtifactAt {
  const named = (name: string) => pages.find((page) => page.path === `${folderOf(page.path)}/${name}`);
  return named("index.html") ?? named("index.md") ?? pages[0]!;
}

/** A file a turn sent that is a page of an artifact the same turn has a card for. */
export interface SentPage {
  file: TurnAttachment;
  /** The page of the artifact it was sent from. */
  at: ArtifactAt;
  /** The card's artifact. */
  key: string;
}

/**
 * Of the files a turn's agent sent, the ones read from a page of an artifact that turn's own steps wrote, by what the
 * daemon recorded of each (`TurnAttachment.page`): the card of that artifact names them. A file sent from an artifact
 * no step of the turn wrote has no card under this reply to be named in, and stays the row it is.
 */
export function sentFromCards(turn: Pick<ChatTurn, "attachments">, cards: readonly MadeArtifact[]): SentPage[] {
  return (turn.attachments ?? []).flatMap((file) => {
    const at = file.direction === "out" && file.page ? artifactOfPage(file.page) : null;
    return at && cards.some((card) => card.key === keyOf(at)) ? [{ file, at, key: keyOf(at) }] : [];
  });
}

/** Newest first. */
export function artifactsIn(turns: readonly Pick<ChatTurn, "steps" | "startedAt" | "endedAt">[]): MadeArtifact[] {
  const found = new Map<string, MadeArtifact>();
  for (const turn of turns) {
    const when = turn.endedAt ?? turn.startedAt;
    const pages = new Map<string, { wrote: ArtifactAt[]; there: ArtifactAt[]; tools: string[] }>();
    for (const step of turn.steps) {
      const at = step.kind === "tool_done" && step.page ? artifactOfPage(step.page) : null;
      if (!at) continue;
      const one = pages.get(keyOf(at)) ?? { wrote: [], there: [], tools: [] };
      one.wrote.push(at);
      if (!step.pageGone) one.there.push(at);
      one.tools.push(step.name?.toLowerCase() ?? "");
      pages.set(keyOf(at), one);
    }
    for (const [key, one] of pages) {
      const before = found.get(key);
      // It stands at a page that is still there: with its index deleted and its notes left, the notes open.
      if (!before || when >= before.when) found.set(key, { key, at: firstOf(one.there.length > 0 ? one.there : one.wrote), how: written(one.tools), when, gone: one.there.length === 0 });
    }
  }
  return [...found.values()].sort((a, b) => b.when - a.when);
}
