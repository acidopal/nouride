/**
 * The artifacts a conversation made or changed, read from where the daemon says it: the finished steps' `page` (the
 * dashboard page of what a call wrote). The cards under a reply, the header's count and its list all read through this
 * one function, so they cannot disagree about what an artifact is.
 *
 * An artifact is its folder, `artifacts/<name>/`: two pages of one folder, and the same page written three times, are
 * one. It stands at the page its newest write was to, and says when that turn was.
 */

import type { ChatTurn } from "@nouride/wire";
import { artifactOfPage, type ArtifactAt } from "@/commons/components/artifacts/beside";

/** How its steps wrote it: whole by a write, in place by an edit, or by a command, which says neither. */
export type PageWritten = "Made" | "Changed" | "Written";

export interface MadeArtifact {
  /** Its agent and its folder: what makes two pages one artifact. */
  key: string;
  /** The page its newest write was to. */
  at: ArtifactAt;
  /** What the newest turn that wrote it did to it. */
  how: PageWritten;
  /** When that turn ended, else began. */
  when: number;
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

/** Newest first. */
export function artifactsIn(turns: readonly Pick<ChatTurn, "steps" | "startedAt" | "endedAt">[]): MadeArtifact[] {
  const found = new Map<string, MadeArtifact>();
  for (const turn of turns) {
    const when = turn.endedAt ?? turn.startedAt;
    const pages = new Map<string, { at: ArtifactAt; tools: string[] }>();
    for (const step of turn.steps) {
      const at = step.kind === "tool_done" && step.page ? artifactOfPage(step.page) : null;
      if (!at) continue;
      const one = pages.get(keyOf(at)) ?? { at, tools: [] };
      one.at = at;
      one.tools.push(step.name?.toLowerCase() ?? "");
      pages.set(keyOf(at), one);
    }
    for (const [key, one] of pages) {
      const before = found.get(key);
      if (!before || when >= before.when) found.set(key, { key, at: one.at, how: written(one.tools), when });
    }
  }
  return [...found.values()].sort((a, b) => b.when - a.when);
}
