/**
 * A file attached to the message being written, before it is sent, as the pane's `draft` kind: the person sees what
 * they picked before it goes. Its bytes are the browser's own (an object URL of the picked file), so it opens with
 * nothing asked of the daemon, and only in this tab: a reload has no such file to open.
 *
 * Which of them open is what the dashboard draws of a sent file (`shownAs`): a picture, a video, a sound, a PDF,
 * markdown, text and a table. A Word file and the rest stay a row in the tray.
 */

import { useSyncExternalStore } from "react";
import { shownAs } from "./chat-file";

/** The pane's kind for a file not sent yet. */
export const DRAFT_KIND = "draft";

const drafts = new Map<string, { file: File; url?: string }>();
/** Told when a file comes or goes, so a pane open on one that went says so. */
const listeners = new Set<() => void>();
const told = () => listeners.forEach((listener) => listener());

/** Holds a picked file under its tray id, while it waits to be sent. */
export function keepDraft(id: string, file: File): void {
  drafts.set(id, { file });
  told();
}

/** Lets a file go once it is sent or taken out, and its object URL with it. */
export function dropDraft(id: string): void {
  const url = drafts.get(id)?.url;
  if (url) URL.revokeObjectURL(url);
  drafts.delete(id);
  told();
}

/** Every file let go: the person they were attached by is signed in here no more (`forget-person.ts`). */
export function dropDrafts(): void {
  for (const id of [...drafts.keys()]) dropDraft(id);
}

/** The file waiting under an id and the address its bytes open at, made the first time it is asked; null once it went. */
export function draftOf(id: string): { file: File; url: string } | null {
  const draft = drafts.get(id);
  if (!draft) return null;
  draft.url ??= URL.createObjectURL(draft.file);
  return { file: draft.file, url: draft.url };
}

/** The file waiting under an id, drawn again when it goes (`draftOf`). */
export function useDraft(id: string): { file: File; url: string } | null {
  const held = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, () => drafts.has(id));
  return held ? draftOf(id) : null;
}

/** Whether a file waiting to be sent opens in the pane: it is something the dashboard draws. */
export const opensBeforeSend = (name: string, mimeType: string): boolean => shownAs({ name, mimeType, kind: "", direction: "in" }) !== "other";
