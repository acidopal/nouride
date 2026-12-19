/**
 * What a file's name says it is, for a file an agent sends (`attach.ts`): how a platform should present it, and the
 * type it goes under. Tables, apart from the tool that reads them, so the tool's file holds what it does.
 */

import type { AttachmentType } from "@nouride/shared";

/**
 * Extension → what the platform should treat it as.
 *
 * Deliberately small, and everything unlisted is a `file`. The type only decides how a platform
 * *presents* the bytes — an image inline, a document as a download — so guessing wrong is cosmetic,
 * while a long table of media types is something nobody maintains and everybody trusts.
 */
export const TYPE_BY_EXTENSION: Record<string, AttachmentType> = {
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".gif": "image",
  ".webp": "image",
  ".bmp": "image",
  ".heic": "image",
  ".mp4": "video",
  ".mov": "video",
  ".webm": "video",
  ".mkv": "video",
  ".mp3": "audio",
  ".wav": "audio",
  ".m4a": "audio",
  ".flac": "audio",
  /**
   * The three spellings of an Opus voice note.
   *
   * `.ogg` was the only one, so a file a recorder named `.opus` — which is what most of them do —
   * went out as a plain document. The container is the same; only the extension differs.
   */
  ".ogg": "voice",
  ".opus": "voice",
  ".oga": "voice",
};

export const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".oga": "audio/ogg",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
  // Office formats, because "send me the report" means a docx or an xlsx more often than it means
  // anything else. The long names are the actual registered types; a `.docx` sent as
  // `application/octet-stream` still opens, but it arrives looking like an unknown blob.
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".rtf": "application/rtf",
  ".epub": "application/epub+zip",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".tiff": "image/tiff",
  ".heic": "image/heic",
  ".flac": "audio/flac",
  ".mkv": "video/x-matroska",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".xml": "application/xml",
  ".html": "text/html",
  ".sql": "application/sql",
  ".7z": "application/x-7z-compressed",
  ".tgz": "application/gzip",
  ".json": "application/json",
  ".csv": "text/csv",
  // Named, as a CSV is: sent as an unknown blob, a table of tabs was a file of no kind in the chat that drew it.
  ".tsv": "text/tab-separated-values",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".log": "text/plain",
  ".zip": "application/zip",
  ".tar": "application/x-tar",
  ".gz": "application/gzip",
};

/**
 * The reverse of `MIME_BY_EXTENSION`, for naming a download whose URL carries no extension.
 *
 * **First one wins**, which is why the table lists `.jpg` before `.jpeg`. Built the obvious way with
 * `Object.fromEntries` the last would win instead, and `image/jpeg` would name every download
 * `.jpeg` — correct, unusual, and decided by the order somebody happened to type two lines in.
 */
export const EXTENSION_BY_MIME: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [extension, mime] of Object.entries(MIME_BY_EXTENSION)) {
    map[mime] ??= extension;
  }
  return map;
})();
