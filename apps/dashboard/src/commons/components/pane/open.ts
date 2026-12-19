/**
 * What the pane has open, said two ways.
 *
 * To what would open something in it: the Chats page gives a way to (`OpenPaneContext`), and a card or a file's row
 * anywhere under it asks for a kind and an id. Where no page gives one (the floating chat, a room), there is no pane,
 * and what would have opened there opens full screen instead.
 *
 * And to the agent: what a conversation's pane has open is sent with each message written there (`paneOpenIn`, read
 * as the message is sent): `{ kind, id, at }`, where `at` is the second a video or a sound is at. Kept for this window
 * only, by the conversation: the pane says it while it is drawn and takes it back as it closes.
 */

import { createContext, useCallback, useEffect } from "react";
import type { PaneOpen } from "./address";

/** Opens something in the pane beside the conversation; null where no pane is. */
export const OpenPaneContext = createContext<((open: PaneOpen) => void) | null>(null);

/** Takes the second a video or a sound drawn in the pane is at; null where what plays is in no pane. */
export const PlayedAtContext = createContext<((second: number | undefined) => void) | null>(null);

export interface PaneReport extends PaneOpen {
  /** The second a video or a sound is at, where what is open is one. */
  at?: number;
}

const reported = new Map<string, PaneReport>();

/** What the conversation's pane has open now, or null with nothing open. */
export function paneOpenIn(conversation: string): PaneReport | null {
  return reported.get(conversation) ?? null;
}

/**
 * Says what is open in the conversation's pane while the caller is drawn, and gives back the way to say where in it
 * (`at`: a whole second, or nothing once it is none). Written as it changes and never drawn from, so a video playing
 * draws nothing again.
 */
export function usePaneReport(conversation: string | undefined, open: PaneOpen | null): (at: number | undefined) => void {
  const kind = open?.kind;
  const id = open?.id;
  useEffect(() => {
    if (!conversation || !kind || id === undefined) return;
    const mine: PaneReport = { kind, id };
    reported.set(conversation, mine);
    return () => {
      if (reported.get(conversation) === mine) reported.delete(conversation);
    };
  }, [conversation, kind, id]);
  return useCallback(
    (at: number | undefined) => {
      const now = conversation ? reported.get(conversation) : undefined;
      if (!now || now.kind !== kind || now.id !== id) return;
      if (at === undefined || !Number.isFinite(at) || at < 0) delete now.at;
      else now.at = Math.floor(at);
    },
    [conversation, kind, id],
  );
}
