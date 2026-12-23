/**
 * The files of a reply that its artifact's card names, and the ones left to draw as rows.
 *
 * An agent that makes an artifact and sends one of its pages (`send` on the PDF it just wrote) put the file in
 * the chat twice: a row for the file and a card for the artifact that holds it. The daemon says which page of the
 * agent's artifact a sent file is (`TurnAttachment.page`); where the same reply carries that artifact's card, the file
 * is drawn there, by its name, and opens the panel at that page.
 *
 * Only while the page is there: the card asks the daemon about its artifact (`cardAbout`, the one question the card
 * and this hook share), and a file whose artifact is gone, or is no longer among its pages, is a row again. The copy
 * the chat keeps of it is still the turn's, and still opens. An artifact the transcript says was removed
 * (`MadeArtifact.gone`) is not asked about at all.
 */

import { useQueries } from "@tanstack/react-query";
import type { ChatTurn, TurnAttachment } from "@nouride/wire";
import { api } from "@/commons/lib/api";
import { artifactsIn, sentFromCards, type SentPage } from "@/commons/lib/conversation-artifacts";
import type { ArtifactAt } from "@/commons/components/artifacts/beside";

/** What a card asks about its artifact: its title, its picture and its pages. */
export const cardAbout = (at: ArtifactAt) => ({ queryKey: ["artifact-about", at.agentId, at.path], queryFn: () => api.artifactAbout(at.agentId, at.path), retry: false, staleTime: 30_000 });

export interface SentInCards {
  /** The files the agent sent that are drawn as rows. */
  rows: TurnAttachment[];
  /** The sent files a card names, by the card's key. */
  named: ReadonlyMap<string, SentPage[]>;
}

export function useSentInCards(turn: Pick<ChatTurn, "steps" | "startedAt" | "endedAt" | "attachments">): SentInCards {
  const cards = artifactsIn([turn]);
  const sent = sentFromCards(turn, cards);
  // A card of an artifact that was removed asks nothing, and names no file: each is a row again.
  const asked = cards.filter((card) => !card.gone && sent.some((one) => one.key === card.key));
  const abouts = useQueries({ queries: asked.map((card) => cardAbout(card.at)) });
  const named = new Map<string, SentPage[]>();
  for (const one of sent) {
    const at = asked.findIndex((card) => card.key === one.key);
    if (at < 0) continue;
    const about = abouts[at];
    // Not yet answered is there: a row drawn for a moment and taken away again would move the chat under the reader.
    const there = !about?.isError && (about?.data === undefined || about.data.pages.some((page) => page.path === one.at.path));
    if (there) named.set(one.key, [...(named.get(one.key) ?? []), one]);
  }
  const folded = new Set([...named.values()].flat().map((one) => one.file));
  return { rows: (turn.attachments ?? []).filter((file) => file.direction === "out" && !folded.has(file)), named };
}
