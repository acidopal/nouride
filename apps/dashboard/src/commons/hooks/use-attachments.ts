/**
 * Files waiting to be sent with the next message.
 *
 * Upload happens on pick, not on send. A person attaches three screenshots and then spends a minute
 * writing, and doing the work in that minute is the difference between "send" being instant and "send"
 * being a progress bar — and between a file that is too large being refused now, while they can pick a
 * different one, and being refused after they have written a paragraph.
 *
 * They are the box's, not the page's (`lib/chat-box.ts`): a file goes on uploading while another page is open, and is
 * attached still on the way back. What this tab holds of one, its bytes for a preview and for the pane to open, is
 * `lib/draft-file.ts`'s until the file is sent or taken out.
 */

import { useCallback } from "react";
import { api, ApiError } from "@/commons/lib/api";
import type { AttachedFile } from "@/commons/components/ui/FileDrop";
import { addFiles, endUpload, isUploading, readyFiles, removeFiles, useBoxFiles, type BoxFile, type ReadyAttachment } from "@/commons/lib/chat-box";
import { draftOf, keepDraft, opensBeforeSend } from "@/commons/lib/draft-file";

export interface Attachments {
  /** For the tray. */
  files: AttachedFile[];
  /** Uploaded and ready to travel with a message. */
  ready: ReadyAttachment[];
  /** Something is still on its way up — the send waits for this. */
  uploading: boolean;
  add: (files: File[]) => void;
  remove: (id: string) => void;
  /** Every file taken out: the message they were for was put aside for another one. */
  clear: () => void;
}

/** Said on a file whose upload this page's reload cut off: its bytes went with the page. */
const CUT_OFF = "not uploaded: attach it again";

/** A file of the box as the tray draws it: an image with its picture, while this tab has the picture. */
function drawn(file: BoxFile): AttachedFile {
  const { id, name, mimeType, bytes } = file;
  // Only images get a preview. An object URL for a 40MB video shows nothing useful.
  const image = mimeType.startsWith("image/") ? draftOf(id)?.url : undefined;
  return {
    id,
    name,
    mimeType,
    bytes,
    ...(image ? { previewUrl: image } : {}),
    opens: draftOf(id) !== null && opensBeforeSend(name, mimeType),
    ...(file.stored ? { status: "ready" } : isUploading(id) ? { status: "uploading" } : { status: "error", error: file.error ?? CUT_OFF }),
  };
}

function attach(box: string, picked: File[]): void {
  if (picked.length === 0) return;
  const fresh: BoxFile[] = picked.map((file) => ({
    id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    mimeType: file.type || "application/octet-stream",
    bytes: file.size,
  }));
  fresh.forEach((file, index) => keepDraft(file.id, picked[index]!));
  addFiles(box, fresh);

  /**
   * One request for the batch, and the results matched back by position.
   *
   * The daemon answers in the order it was given, which is what makes this safe — and a per-file
   * request would multiply the round trips for the common case of dropping a handful of screenshots.
   */
  void api.chatUpload(picked).then(
    ({ files }) => fresh.forEach(({ id }, index) => endUpload(id, files[index] ? { stored: files[index] } : {})),
    (err: unknown) => {
      // The daemon's own sentence when it has one — "shot.png is 30MB, the limit is 20MB" is written
      // for the person looking at the tray, and replacing it with "upload failed" throws away the
      // only useful half.
      const error = err instanceof ApiError ? err.message : "could not be uploaded";
      for (const { id } of fresh) endUpload(id, { error });
    },
  );
}

export function useAttachments(box: string): Attachments {
  const kept = useBoxFiles(box);
  return {
    files: kept.map(drawn),
    ready: readyFiles(kept),
    uploading: kept.some((file) => isUploading(file.id)),
    add: useCallback((picked: File[]) => attach(box, picked), [box]),
    remove: useCallback((id: string) => removeFiles(box, [id]), [box]),
    clear: useCallback(() => removeFiles(box), [box]),
  };
}
