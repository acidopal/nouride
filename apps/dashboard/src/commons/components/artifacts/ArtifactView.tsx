/**
 * An artifact open to be looked at: beside its chat (`mode: "beside"`, on the Chats page from a laptop's width up), or
 * full screen on its own address (`"full"`), edge to edge, with the chat of the conversation it came from over it
 * (`PageChat`), for whoever may write. Its page sat in a framed card with no way back and no chat (the first walk of
 * this flow).
 *
 * It opens in Preview: the page as the agent wrote it, running, with no edit marks. Edit is the same page stopped (its
 * clicks, links and scripts do nothing), where an element is picked to Ask about or to Edit words of (`use-editing.ts`);
 * what is asked is collected in the box of the conversation the page came from (`chat-draft.ts`), with a numbered pin on
 * each element. It loads again by itself when its file changes (`usePageVersion`; in Edit, `useEditFollows`), so a
 * change asked for in the chat is seen without a reload. Where it names its sources, Sources opens them in the one panel beside the page (under it on a
 * phone), and a calculation chosen there is outlined on the page itself. Opened by a signed-in member, the daemon is first asked (a POST) to give each text element an
 * id, so an edit names the element it changes.
 */

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { SearchCheck } from "lucide-react";
import { api } from "@/commons/lib/api";
import type { ArtifactEdit } from "@/commons/lib/api.artifacts";
import { useChatAsks } from "@/commons/lib/chat-draft";
import { canWrite, useMe } from "@/commons/lib/session";
import { ErrorNote } from "@/commons/components/ui/ui";
import { useToast } from "@/commons/components/ui/toast";
import { cn } from "@/commons/lib/utils";
import { BesideBar, FullBar, type BarActions } from "./ArtifactBar";
import { folderName, type ArtifactAt } from "./beside";
import { EditBar } from "./EditBar";
import { PageChat } from "./PageChat";
import { SharePanel } from "./SharePanel";
import { SourcesPanel } from "./SourcesPanel";
import { useLaptop } from "@/commons/hooks/use-wide";
import { useChatCovers } from "./use-chat-covers";
import { useEditFollows } from "./use-edit-follows";
import { useLetGoOutside } from "./use-let-go-outside";
import { useEditing } from "./use-editing";
import { usePageChatState, useTurnRunning, useUnseen } from "./use-page-chat";
import { usePageVersion } from "./use-page-version";
import { usePreviewFrame } from "./use-preview-frame";
import { useShares } from "./use-shares";
import { useSources } from "./use-sources";

export function ArtifactView({ at, mode, from, agentName, onClose }: { at: ArtifactAt; mode: "beside" | "full"; from?: string; agentName?: string; onClose?: () => void }) {
  const { agentId, path } = at;
  const me = useMe();
  const toast = useToast();
  const writer = canWrite(me.data ?? null);
  const [phone, setPhone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  /** A person's words a save refused: the frame shows the page as it is now, and these beside it. */
  const [lost, setLost] = useState<string[]>([]);
  const asks = useChatAsks(from);
  const chatted = mode === "full" && Boolean(from) && writer;
  const [chatState, setChatState] = usePageChatState();
  const editing = useEditing(agentId, path, {
    onError: setError,
    // In the box, not sent: the chat beside the page, or over it full screen, shown to take it.
    onAsk: (ask, page, channel) => {
      asks.add({ ...ask, page, channel, note: "" });
      if (chatted && chatState !== "expanded") setChatState("floating");
    },
  });
  // The minimized field has no rows: with elements picked, the chat stands as the panel, whose box takes them.
  const chatShown = asks.rows.length > 0 && chatState === "minimized" ? "floating" : chatState;
  const unseen = useUnseen(from ?? "", chatted && chatState === "closed");
  const save = useMutation({
    mutationFn: (edits: ArtifactEdit[]) => api.artifactEdit({ agent: agentId, path: editing.editPage ?? path, edits }),
    onSuccess: (done) => {
      toast.success(done.plain);
      took(done.sha256);
      setLost([]);
      setError(null);
      editing.end();
    },
    onError: (err: unknown, edits) => {
      setError(err);
      setLost(edits.map((edit) => edit.after.join("")));
      editing.end();
    },
  });
  const { about, ready, version, changedAt, took } = usePageVersion({ agentId, path, writer, signingIn: me.isLoading, saving: save.isPending, onError: setError });
  const changes = [...editing.pending.values()];
  useLetGoOutside(editing.frame, editing.channel);
  const behind = useEditFollows({ agentId, channel: editing.channel, editPage: editing.editPage, openedOn: editing.openedOn, unsaved: changes.length > 0, saving: save.isPending, reopen: editing.reopen });
  // Edit's address while editing; else Preview's, asked for once the page's ids are given and again when its file changes.
  const preview = usePreviewFrame({ agentId, path: editing.previewAt, channel: editing.previewChannel, version, enabled: ready, onError: setError });
  const src = editing.editSrc ?? preview;
  const sources = useSources(agentId, path, version);
  /** The one panel beside the page: one of its kinds at a time, or none. */
  const [side, setSide] = useState<"sources" | "share" | null>(null);
  const laptop = useLaptop();
  // Below a laptop's width the panel stands under the page, where the chat floats: the chat goes to its field for it.
  const toSide = (kind: "sources" | "share") => {
    setSide(side === kind ? null : kind);
    if (side !== kind && !laptop && chatState === "floating") setChatState("minimized");
  };
  const shares = useShares(agentId, path, version);
  const chatFoot = useChatCovers({ frame: editing.frame, channel: editing.channel, started: editing.editable !== null, laid: `${chatShown} ${side}` });
  // On a phone the chat's field lies over the window's foot: the frame ends above it, or a page's last lines could
  // not be scrolled out from under it. With a panel under the page it is the panel that ends there, and sees to it.
  const underFrame = chatShown === "minimized" && side === null ? chatFoot.height : 0;
  const check = useQuery({ queryKey: ["artifact-check", agentId, path], queryFn: () => api.artifactCheck(agentId, path), retry: false, enabled: ready });
  const title = about?.title ?? folderName(path);
  const who = agentName ?? agentId;
  // While its conversation's turn works on it, the person's words wait: saved meanwhile, the turn wrote over them.
  const working = useTurnRunning(from ?? "", writer && !editing.channel);
  const waits = working ? `${who} is still working on this page: Edit opens when it is done.` : undefined;


  const actions: BarActions = {
    phone,
    setPhone,
    // Drawn where the artifact names its sources, right or wrong: a page with none has no entry for them.
    ...(sources.present ? { sources: { count: sources.count, open: side === "sources", onPress: () => toSide("sources") } } : {}),
    // The page's live guest links are counted in the bar; whoever may only read sees them, and makes none.
    share: { live: shares.live, open: side === "share", onPress: () => toSide("share") },
    ...(writer
      ? {
          mode: {
            editing: Boolean(editing.channel),
            onSelect: (edit: boolean) => (edit ? void editing.begin() : editing.end()),
            ...(waits ? { editOff: waits } : !ready || working || editing.opening ? { editOff: true as const } : {}),
            ...(changes.length > 0 ? { previewOff: "Save or discard your changes first." } : {}),
          },
        }
      : {}),
  };

  // The pins on the page: one for each row picked on this load of it, numbered by the list's order. A row from another
  // load (kept across a reload) has no element here, and keeps its number.
  const refs = asks.rows.map((row) => (row.channel === editing.channel ? row.ref : ""));
  const pinned = refs.join(",");
  useEffect(() => {
    if (!editing.channel || editing.editable === null) return;
    editing.frame.current?.contentWindow?.postMessage({ nrArtifact: editing.channel, kind: "pins", refs: pinned ? pinned.split(",") : [] }, "*");
  }, [editing.channel, editing.editable, editing.frame, pinned]);

  return (
    <div className={cn("flex min-h-0 flex-col bg-base-100", mode === "full" ? "h-dvh" : "h-full border-l border-base-content/[0.08]")} data-artifact-view={mode} data-artifact-path={path}>
      {mode === "beside" ? (
        <BesideBar at={at} title={title} actions={actions} {...(from ? { from } : {})} onClose={onClose ?? (() => {})} />
      ) : (
        <FullBar
          at={at}
          title={title}
          // Whose page, and when it changed: never the folder it is in, a path in a person's bar.
          line={working ? `${who} · still working on it` : changedAt ? `${who} · changed just now` : who}
          actions={actions}
          {...(from ? { from } : {})}
          {...(chatted && chatState === "closed" ? { chat: { who, unseen, onOpen: () => setChatState("floating") } } : {})}
        />
      )}
      {editing.channel ? (
        <EditBar who={who} editable={editing.editable} computed={editing.computed} note={editing.note} behind={behind} changes={changes} saving={save.isPending} onSave={() => save.mutate(changes.map(({ id, before, after }) => ({ id, before, after })))} onDiscard={editing.end} />
      ) : null}
      <div className="shrink-0 px-3 empty:hidden">
        <ErrorNote error={error} />
        {(check.data?.findings?.length ?? 0) > 0 && check.data ? (
          <details className="my-2 rounded-xl bg-base-200/50 px-3 py-2 text-sm" data-check-findings={check.data.findings.length}>
            <summary className="flex cursor-pointer items-center gap-2 text-base-content/80">
              <SearchCheck size={14} aria-hidden="true" /> {check.data.findings.length === 1 ? "1 thing the check found" : `${check.data.findings.length} things the check found`}
            </summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-base-content/75">
              {check.data.findings.map((finding) => (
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
      {/* The page, and the chat docked beside it when expanded from a laptop's width (`PageChat`); over it otherwise. */}
      <div className="flex min-h-0 flex-1 max-lg:flex-col" data-side-row="">
        <div className={cn("relative flex min-h-0 min-w-0 flex-1 justify-center", phone && "bg-base-200/60 py-3")} {...(underFrame > 0 ? { style: { paddingBottom: underFrame } } : {})} data-frame-room={underFrame}>
          {ready && src ? (
            <iframe
              ref={editing.frame}
              key={src}
              src={src}
              onLoad={editing.onLoad}
              title={`Artifact ${title}`}
              sandbox="allow-scripts"
              // The frame holds no cookie or storage of the dashboard's, whatever origin the page is served from.
              {...{ credentialless: "" }}
              referrerPolicy="no-referrer"
              data-artifact-frame={editing.channel ? "edit" : "view"}
              data-version={version}
              className={cn("h-full bg-white", phone ? "w-[390px] max-w-full rounded-xl border border-base-content/10" : "w-full")}
            />
          ) : (
            <span className="loading loading-spinner loading-sm self-center" />
          )}
        </div>
        {chatted && from ? <PageChat from={from} agentId={agentId} who={who} title={title} shown={chatShown} onState={setChatState} onCovers={chatFoot.setFoot} /> : null}
        {side === "sources" ? <SourcesPanel agentId={agentId} path={path} version={version} onOutline={editing.outline} onClose={() => setSide(null)} /> : null}
        {side === "share" ? <SharePanel agentId={agentId} path={path} version={version} canWrite={writer} onClose={() => setSide(null)} /> : null}
      </div>
    </div>
  );
}
