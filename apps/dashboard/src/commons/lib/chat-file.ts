/**
 * A file of a conversation as the pane's `file` kind: one a person attached or an agent sent, named by its turn and
 * its place among the turn's files, which is also how the daemon addresses its bytes.
 *
 * Which of them open there is what the dashboard can draw (`shownAs`): a picture, a video, a sound, a PDF, markdown
 * and text. Any other file is one to download. The files of one message page together, and a file an agent sends
 * again under the same name is the same file written again: the pane follows it and says who changed it.
 */

import type { ChatTurn, TurnAttachment } from "@nouride/wire";
import { viewKind, type ViewKind } from "./view";

/** The pane's kind for a conversation's file. */
export const FILE_KIND = "file";

/** A file's id: its turn, then its place among the turn's files. Null for one whose bytes are not kept. */
export function fileIdOf(file: TurnAttachment): string | null {
  const match = /^turns\/([^/]+)\/files\/(\d+)$/.exec(file.url ?? "");
  return match ? `${decodeURIComponent(match[1]!)}/${match[2]}` : null;
}

/**
 * What a conversation's file is drawn as, by what its turn says of it: its kind where a chat platform named one (a
 * clip passed on as plain bytes), then its type and its name as the preview page reads them.
 */
export function shownAs(file: TurnAttachment): Exclude<ViewKind, "page"> {
  if (file.mimeType.startsWith("image/") || file.kind === "image") return "picture";
  if (file.mimeType.startsWith("video/") || file.kind === "video") return "video";
  if (file.mimeType.startsWith("audio/") || file.kind === "audio" || file.kind === "voice") return "audio";
  const kind = viewKind("", file.name, file.mimeType);
  return kind === "page" ? "text" : kind;
}

/** Whether a file opens in the pane: its bytes are kept, and it is something the dashboard draws. */
export const opensInPane = (file: TurnAttachment): boolean => fileIdOf(file) !== null && shownAs(file) !== "other";

export interface FoundFile {
  file: TurnAttachment;
  turn: ChatTurn;
  /** The files of its message that open too, each by its id, in their order: what the pane pages through. */
  pages: string[];
}

/** The file an id names among a conversation's turns. */
export function fileIn(turns: readonly ChatTurn[], id: string): FoundFile | null {
  for (const turn of turns) {
    const file = (turn.attachments ?? []).find((one) => fileIdOf(one) === id);
    if (!file) continue;
    // A message is one side of a turn: what the person attached, or what the agent sent back.
    const pages = (turn.attachments ?? []).filter((one) => one.direction === file.direction && opensInPane(one)).map((one) => fileIdOf(one)!);
    return { file, turn, pages };
  }
  return null;
}

/** The newest file an agent sent under the same name in a turn after this one's: the file, written again. */
export function sentAgain(turns: readonly ChatTurn[], id: string): { id: string; turn: ChatTurn } | null {
  const at = turns.findIndex((turn) => (turn.attachments ?? []).some((one) => fileIdOf(one) === id));
  const open = at < 0 ? undefined : turns[at]!.attachments!.find((one) => fileIdOf(one) === id);
  if (!open) return null;
  for (const turn of turns.slice(at + 1).reverse()) {
    const again = (turn.attachments ?? []).find((one) => one.direction === "out" && one.name === open.name && opensInPane(one));
    if (again) return { id: fileIdOf(again)!, turn };
  }
  return null;
}
