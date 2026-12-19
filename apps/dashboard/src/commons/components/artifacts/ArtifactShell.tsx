/**
 * What stands around an artifact's page, whatever the page is: beside its chat (`mode: "beside"`), the pane's frame
 * with the artifact's buttons in its bar; full screen on its own address (`"full"`), the artifact's own bar, edge to
 * edge. Either way ‹ 1 / n › steps through the pages of its artifact: beside the chat the pane opens the next one, full
 * screen the address becomes that page's. And what is said over a page (`PageNotes`).
 */

import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { SearchCheck } from "lucide-react";
import { PaneFrame, PanePager } from "@/commons/components/pane/Pane";
import { ErrorNote } from "@/commons/components/ui/ui";
import { BesideButtons, FullBar, type BarActions, type ClosedChat } from "./ArtifactBar";
import { artifactId, artifactOfId, type ArtifactAt } from "./beside";

/** What is said over the page: an error, what its check found, and a person's words a save refused. */
export function PageNotes({ error, findings, lost = [] }: { error: unknown; findings: readonly string[]; lost?: readonly string[] }) {
  return (
    <div className="shrink-0 px-3 empty:hidden">
      <ErrorNote error={error} />
      {findings.length > 0 ? (
        <details className="my-2 rounded-xl bg-base-200/50 px-3 py-2 text-sm" data-check-findings={findings.length}>
          <summary className="flex cursor-pointer items-center gap-2 text-base-content/80">
            <SearchCheck size={14} aria-hidden="true" /> {findings.length === 1 ? "1 thing the check found" : `${findings.length} things the check found`}
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-base-content/75">
            {findings.map((finding) => (
              <li key={finding}>{finding}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {lost.length > 0 ? (
        <div className="my-2 rounded-xl bg-base-200/50 px-3 py-2 text-sm" data-lost>
          <p className="text-base-content/75">Not saved. The page is shown as it is now; your words were:</p>
          <ul className="mt-1 list-disc pl-5">
            {lost.map((words, i) => (
              <li key={i} className="break-words">
                {words}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export interface ShellProps {
  at: ArtifactAt;
  mode: "beside" | "full";
  from?: string | undefined;
  title: string;
  /** Whose page it is, by the agent's name. */
  who: string;
  /** Its conversation's turn is working on it. */
  working: boolean;
  /** When its file was written again while it was open. */
  changedAt: number | null;
  actions: BarActions;
  /** The pages of its artifact, each by its path in the agent's folder, this one among them. */
  pages: readonly string[];
  /** The page's chat, closed: the full bar's button that opens it again. */
  chat?: ClosedChat | undefined;
  children: ReactNode;
}

export function ArtifactShell({ at, mode, from, title, who, working, changedAt, actions, pages, chat, children }: ShellProps) {
  const navigate = useNavigate();
  const ids = pages.map((path) => artifactId({ agentId: at.agentId, path }));
  if (mode === "beside") {
    const where = (
      <span className="font-mono">
        {at.agentId} · {at.path}
      </span>
    );
    return (
      <PaneFrame title={title} line={where} pages={ids} buttons={<BesideButtons at={at} actions={actions} {...(from ? { from } : {})} />} changed={changedAt ? { by: who, at: changedAt } : null} tag={{ "data-artifact-view": mode, "data-artifact-path": at.path }}>
        {children}
      </PaneFrame>
    );
  }
  const toPage = (id: string) => {
    const to = artifactOfId(id);
    // In place of this page: the way back leads to the chat, not through every page looked at.
    if (to) void navigate({ to: "/artifacts/$agentId/$", params: { agentId: to.agentId, _splat: to.path }, search: from ? { from } : {}, replace: true });
  };
  return (
    <div className="flex h-dvh min-h-0 flex-col bg-base-100" data-artifact-view={mode} data-artifact-path={at.path}>
      <FullBar
        at={at}
        title={title}
        // Whose page, and when it changed: never the folder it is in, a path in a person's bar.
        line={working ? `${who} · still working on it` : changedAt ? `${who} · changed just now` : who}
        actions={actions}
        {...(ids.length > 1 ? { pager: <PanePager pages={ids} at={artifactId(at)} onAt={toPage} /> } : {})}
        {...(from ? { from } : {})}
        {...(chat ? { chat } : {})}
      />
      {children}
    </div>
  );
}
