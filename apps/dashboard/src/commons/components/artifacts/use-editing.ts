/**
 * An artifact's two loads of one frame, and the edit session on the second (`ArtifactView`).
 *
 * Preview loads the page as it is (`use-preview-frame.ts` asks for its address), with a channel of its own: the engine's small script there says which page of the
 * folder is shown (`shown`) and, asked, sends that page's markup and scroll (`snapshot`). Edit asks for that snapshot
 * (waiting a moment for it), has the daemon make the page for editing from it (`artifactEditView`, which answers the
 * frame's address), and loads that with a channel of its own: the page's own scripts do not run there, one script of the
 * engine's does, and each message it tells carries the channel this hook made. A message without it, or from another
 * window, is dropped, and so is any while the page is not being edited. If the frame loads a second time while editing
 * (the page moved it), the page is made for editing again and the changes not saved are dropped. What to save, and for
 * which agent and file, is the page's own: the frame says only which element and what words. Each load of Edit keeps
 * the hash its file had as it opened (`openedOn`), which `use-edit-follows.ts` holds the file's newer ones against.
 *
 * Opened again for a change of the agent's (`reopen`), Edit goes the way a person would: Preview loads the new page,
 * its own scripts draw it, and Edit is made from that. Made from the file alone, a page whose charts and figures its
 * scripts draw came back empty, since no script runs in Edit.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/commons/lib/api";
import type { ArtifactEdit } from "@/commons/lib/api.artifacts";
import type { AskRow } from "@/commons/lib/chat-draft";

interface Pending extends ArtifactEdit {
  computed: string | null;
}

/** An element the person asked about, as the frame's script tells it. */
export type PickedAsk = Omit<AskRow, "channel" | "page" | "note">;

/** How long Edit waits for Preview's page to say what it shows, before it opens the page as the file has it. */
const SNAPSHOT_MS = 700;
/** Opened again for the agent's change: how long Preview's new page is let draw after it says it is shown. */
const DRAWN_MS = 800;
/** …and how long its load is waited for, before Edit opens on what Preview has. */
const LOAD_MS = 5_000;

/** A channel id: 24 characters a frame cannot guess, made for each load. */
function newChannel(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => "abcdefghijklmnopqrstuvwxyz0123456789"[byte % 36]).join("");
}

/** A page of the artifact's folder, as its script names it: relative, inside the folder. */
const isPage = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length < 300 && !value.startsWith("/") && !value.split("/").includes("..");

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/** The page's path in the agent's folder, from the artifact's own and the page's name inside its folder. */
const pagePath = (path: string, page: string) => `${folderOf(path)}/${page}`;

/** Preview's page markup and name, or null when it does not answer in time (a page too large says `html: null` itself). */
function snapshotOf(win: Window | null | undefined, previewChannel: string) {
  return new Promise<{ page: string; html: string | null } | null>((resolve) => {
    if (!win) return resolve(null);
    const done = (value: { page: string; html: string | null } | null) => {
      clearTimeout(timer);
      window.removeEventListener("message", heard);
      resolve(value);
    };
    const heard = (event: MessageEvent) => {
      const data = event.data as { nrArtifact?: unknown; kind?: unknown; page?: unknown; html?: unknown } | null;
      if (event.source !== win || !data || data.nrArtifact !== previewChannel || data.kind !== "snapshot" || !isPage(data.page)) return;
      done({ page: data.page, html: typeof data.html === "string" ? data.html : null });
    };
    const timer = setTimeout(() => done(null), SNAPSHOT_MS);
    window.addEventListener("message", heard);
    win.postMessage({ nrArtifact: previewChannel, kind: "snapshot?" }, "*");
  });
}

/**
 * Edit to open again once Preview's new page is drawn (`reopen`). The wait is first for Preview's page, then, once its
 * script says the page is shown, for a moment for its scripts to draw, counted again from the frame's load where that
 * comes after: the script says so as the page is read, before its files are, and a page that draws from a data file
 * draws after its load. Said again, neither moves it a second time. `opens` is the press on Edit it makes, given once
 * it exists; a press meanwhile opens it once (`cancel`).
 */
function useOpenAgain() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitsFor = useRef<"load" | "drawn">("load");
  /** The page said it is shown, and the frame's load came after it: each moves the wait once. */
  const heard = useRef({ shown: false, loaded: false });
  const opens = useRef<() => Promise<void>>(async () => {});
  const follow = (what: "load" | "drawn") => {
    if (timer.current) clearTimeout(timer.current);
    waitsFor.current = what;
    timer.current = setTimeout(
      () => {
        timer.current = null;
        void opens.current();
      },
      what === "load" ? LOAD_MS : DRAWN_MS,
    );
  };
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);
  return {
    opens,
    cancel,
    wait: () => {
      heard.current = { shown: false, loaded: false };
      follow("load");
    },
    loaded: () => {
      if (!timer.current || !heard.current.shown || heard.current.loaded) return;
      heard.current.loaded = true;
      follow("drawn");
    },
    shown: () => {
      if (!timer.current || heard.current.shown) return;
      heard.current.shown = true;
      follow("drawn");
    },
  };
}

export function useEditing(agentId: string, path: string, { onAsk, onError }: { onAsk: (ask: PickedAsk, page: string, channel: string) => void; onError: (error: unknown) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [previewChannel] = useState(newChannel);
  /** Where Preview's frame loads: the artifact's own page, then the page Edit was on. */
  const [previewAt, setPreviewAt] = useState(path);
  /** The page Preview is on, from its newest `shown`. */
  const shown = useRef(path.slice(path.lastIndexOf("/") + 1));
  const [channel, setChannel] = useState<string | null>(null);
  const [editSrc, setEditSrc] = useState<string | null>(null);
  /** The page Edit is on, in the agent's folder. */
  const [editPage, setEditPage] = useState<string | null>(null);
  /** The file's hash read as this load of Edit was asked for: never newer than the bytes the frame then loads. */
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const loads = useRef(0);
  const alive = useRef(true);
  const [pending, setPending] = useState<Map<string, Pending>>(new Map());
  const [note, setNote] = useState<string | null>(null);
  const [computed, setComputed] = useState<string | null>(null);
  /** How many elements the frame's script made editable, once it says it started; null until then. */
  const [editable, setEditable] = useState<number | null>(null);
  const asked = useRef(onAsk);
  asked.current = onAsk;
  const failed = useRef(onError);
  failed.current = onError;

  const again = useOpenAgain();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Preview: which page it shows.
  useEffect(() => {
    if (channel) return;
    const heard = (event: MessageEvent) => {
      const data = event.data as { nrArtifact?: unknown; kind?: unknown; page?: unknown } | null;
      if (event.source !== frame.current?.contentWindow || !data || data.nrArtifact !== previewChannel || data.kind !== "shown" || !isPage(data.page)) return;
      shown.current = data.page;
      again.shown();
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [channel, previewChannel]);

  const snapshot = useCallback(() => snapshotOf(frame.current?.contentWindow, previewChannel), [previewChannel]);

  /** The page at `at` made for editing, with a channel of its own, and the session started on it. */
  const open = useCallback(
    async (at: string, markup?: string) => {
      const next = newChannel();
      try {
        const [view, was] = await Promise.all([
          api.artifactEditView({ agent: agentId, path: at, channel: next, ...(markup !== undefined ? { shown: markup } : {}) }),
          api.artifactAbout(agentId, at).then(
            (about) => about.sha256,
            () => null,
          ),
        ]);
        if (!alive.current) return;
        loads.current = 0;
        setOpenedOn(was);
        setEditable(null);
        setPending(new Map());
        setComputed(null);
        setEditPage(at);
        setEditSrc(view.src);
        setChannel(next);
      } catch (error) {
        failed.current(error);
      }
    },
    [agentId],
  );

  /** Edit: on the page Preview is on, as it shows it. */
  const begin = useCallback(async () => {
    if (opening) return;
    again.cancel();
    setOpening(true);
    setNote(null);
    try {
      const at = pagePath(path, shown.current);
      await api.artifactIds({ agent: agentId, path: at }).catch(failed.current);
      const seen = await snapshot();
      await open(seen ? pagePath(path, seen.page) : at, seen?.html ?? undefined);
    } finally {
      if (alive.current) setOpening(false);
    }
  }, [agentId, opening, open, path, snapshot]);
  again.opens.current = begin;

  /** Back to Preview, on the page Edit was on. */
  const end = useCallback(() => {
    loads.current = 0;
    if (editPage) setPreviewAt(editPage);
    setEditable(null);
    setPending(new Map());
    setComputed(null);
    setEditSrc(null);
    setEditPage(null);
    setOpenedOn(null);
    setChannel(null);
  }, [editPage]);

  /** The page in Edit made for editing again, as its file has it now: by Preview, which runs its scripts. */
  const reopen = useCallback(async () => {
    if (!editPage) return;
    end();
    again.wait();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `again` sets a ref and a timer, the same each render
  }, [editPage, end]);

  useEffect(() => {
    if (!channel) return;
    const heard = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { nrArtifact?: unknown; kind?: string; id?: string | null; before?: string[]; after?: string[]; computed?: string | null; script?: string; count?: number; ref?: unknown; tag?: unknown; words?: unknown; label?: unknown; within?: unknown; withinId?: unknown } | null;
      if (!data || data.nrArtifact !== channel) return;
      if (data.kind === "ask") {
        const { ref, tag, words, label, within, withinId } = data;
        const named = [tag, words, label, within].every((one) => typeof one === "string") && [data.id, withinId].every((id) => typeof id === "string" || id === null);
        if (typeof ref === "string" && /^r[0-9]+$/.test(ref) && named && editPage) {
          const cut = (one: unknown, most: number) => String(one).slice(0, most);
          asked.current({ ref, id: data.id as string | null, tag: cut(tag, 40), words: cut(words, 80), label: cut(label, 80), within: cut(within, 80), withinId: withinId as string | null }, editPage, channel);
        }
      } else if (data.kind === "ready") setEditable(typeof data.count === "number" ? data.count : 0);
      else if (typeof data.id !== "string") return;
      else if (data.kind === "edit" && Array.isArray(data.before) && Array.isArray(data.after)) {
        const { id, before, after } = data as Required<Pick<typeof data, "id" | "before" | "after">> & { id: string };
        setPending((now) => {
          const next = new Map(now);
          if (JSON.stringify(before) === JSON.stringify(after)) next.delete(id);
          else next.set(id, { id, before, after, computed: typeof data.computed === "string" ? data.computed : null });
          return next;
        });
      } else if (data.kind === "broken") setNote("Only words can be changed here: that change took part of the page with it, so it is not kept. Undo it, or Discard.");
      else if (data.kind === "computed" && typeof data.script === "string") setComputed(data.script);
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [channel, editPage]);

  /** A second load while editing is the page moving itself: the page is made for editing again. */
  const onLoad = () => {
    // Preview loaded while Edit waits to open again: its scripts are let draw from here.
    if (!channel) again.loaded();
    if (!channel || !editPage) return;
    loads.current += 1;
    if (loads.current > 1) {
      setNote("The page moved itself, so it was opened again for editing. Changes not saved were dropped.");
      void open(editPage);
    }
  };

  /** Sources' figure outlined on the page, in whichever load the frame is on; null takes the outline off. */
  const outline = (source: string | null) => frame.current?.contentWindow?.postMessage({ nrArtifact: channel ?? previewChannel, kind: "outline", source }, "*");

  return { frame, channel, editSrc, previewAt, previewChannel, onLoad, begin, end, reopen, opening, editPage, openedOn, pending, note, setNote, computed, editable, outline };
}
