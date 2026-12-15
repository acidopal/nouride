/**
 * The files of an artifact's folder, served to the page that is in it: the page, its other pages, `lib/`, `data/`,
 * its pictures and fonts. One handler, given a folder: an agent's own on the dashboard, a share's copy for a guest.
 *
 * A page is served with no origin of its own (`artifact-policy.ts`), so to the browser it is another site's page even
 * to the server it came from: what it asks for carries no session cookie, and a `fetch` of its own file is read only
 * if the answer says so. So a folder is not opened by who asks. It is opened once, by a request that could be checked
 * (a signed-in person's, a guest's with the link), which is given an address with a ticket in its path that nobody
 * can guess, and every file under that address is the ticket's to give for as long as it lasts:
 *
 *   GET /artifact/<ticket>/<path in the folder>
 *
 * Outside `/api`, as a webhook's address is: its credential is in its path, and it is kept visibly apart from the
 * routes a session opens. An answer here reads no cookie and sets none, and says `Access-Control-Allow-Origin: *`,
 * which opens nothing: without the ticket there is no address to ask, and with it the file is read with or without
 * that line. What leaves the folder is refused: a part that is `..` or empty (so an absolute path), a `..` or a slash
 * that was encoded, a link (`readUnder` follows none). A file is sent as the type its name says, never as what its
 * bytes look like (`nosniff`), and a stored secret in a text file is hidden as it is in the page.
 */

import type { Hono } from "hono";
import { randomHex, readUnder, type ReadOne, type ReadUnderWhy } from "@nouride/runtime";
import { maskSecrets } from "@nouride/secrets";
import { egressValues } from "@/commons/egress.ts";
import { helperBehindSaid } from "@/service/helper-drift.ts";
import { forEdit } from "./artifact-edit.ts";
import type { ArtifactPlace } from "./artifact-place.ts";
import { FILE_POLICY, folderSources, pagePolicy, type Served } from "./artifact-policy.ts";
import { editScript } from "./artifact-script.ts";
import { HELPER_BEHIND } from "./plain.ts";
import { asPage, framedOnly, PAGE, said } from "./routes/preview.ts";
import { hidden } from "./routes/system-files.ts";
import { leftOut } from "./system-files.ts";

/** Where a ticket's files are. */
export const FOLDER_PATH = "/artifact";

/** A page is read whole to be served: at most this, a choice, as a preview is. */
export const PAGE_MAX = 2 * 1024 * 1024;
/** Any other file of the folder (a library, a data file, a picture, a font): at most this. A choice. */
export const FILE_MAX = 25 * 1024 * 1024;
/** A ticket lasts this long, and the daemon holds at most this many: both choices. */
const TICKET_MS = 12 * 60 * 60 * 1000;
const TICKETS_MAX = 2000;

/** A folder a page is served from: one file of it by its parts under it, or why not. */
export interface Folder {
  read(parts: readonly string[], maxBytes: number): Promise<ReadOne>;
}

/** A folder opened to be served, and how. */
export interface Opened {
  folder: Folder;
  how: Served;
  /** The page around it, where a tab that asks for the page itself is sent. */
  home: string;
  /** The values the secret store holds, hidden wherever a text file has one. */
  known: () => Record<string, string>;
  /** For editing: the channel of the dashboard's page (`artifact-script.ts`). */
  channel?: string;
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
};

const NOT_THERE = "That file is not there.";
const text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: false }).decode(bytes);

/** One part of a path: not empty, not `.` or `..`, no slash, backslash or control character. */
function onePart(part: string): boolean {
  // eslint-disable-next-line no-control-regex
  return part !== "" && part !== "." && part !== ".." && Buffer.byteLength(part) <= 255 && !/[\\/\u0000-\u001f\u007f]/.test(part);
}

/**
 * A file's parts under its folder, from what an address says after the ticket, as it was sent: each part decoded
 * once, then held to `onePart`. Null for anything else, so `..`, `%2e%2e`, `a%2f..%2fb`, `//etc` and `/etc` name
 * nothing.
 */
export function partsOf(rest: string): string[] | null {
  const parts: string[] = [];
  for (const raw of rest.split("/")) {
    let part: string;
    try {
      part = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!onePart(part)) return null;
    parts.push(part);
  }
  return parts.length > 0 && parts.length <= 32 ? parts : null;
}

type Placed = Extract<ArtifactPlace, { ok: true }>;

/**
 * An agent's artifact as a folder: every read is the agent's own (`readUnder`, which follows no link), of a file under
 * the page's folder that the files listing does not hide. A page that is not in a folder of its own under
 * `artifacts/` (an admin may open any `.html` of an agent's) is a folder of that one page: what lies beside it was
 * not written to go with it.
 */
export function agentFolder(place: Placed): Folder {
  const own = place.folder.startsWith("artifacts/");
  return {
    read: async (parts, maxBytes) => {
      const rel = parts.join("/");
      if (!own && rel !== place.name) return { why: "missing" };
      const path = place.folder ? `${place.folder}/${rel}` : rel;
      if (leftOut(`workspace/private/${place.agent}/${path}`)) return { why: "refused" };
      const [read] = await readUnder(place.agent, { under: place.under, paths: [path], maxBytes });
      return read ?? { why: "missing" };
    },
  };
}

const open = new Map<string, Opened & { until: number }>();

/** A folder opened to be served: the ticket its address carries. */
export function openFolder(opened: Opened, now = Date.now()): string {
  for (const [ticket, one] of open) if (one.until <= now) open.delete(ticket);
  // The oldest first: a map keeps the order its keys were set in.
  for (const ticket of open.keys()) {
    if (open.size < TICKETS_MAX) break;
    open.delete(ticket);
  }
  const ticket = randomHex(32);
  open.set(ticket, { ...opened, until: now + TICKET_MS });
  return ticket;
}

/** The folder a ticket opens, while it lasts. */
export function folderOf(ticket: string, now = Date.now()): Opened | null {
  const found = open.get(ticket);
  return found && found.until > now ? found : null;
}

/** A ticket's address for one file: each part of its path encoded. */
export const fileAddress = (ticket: string, path: string) => `${FOLDER_PATH}/${ticket}/${path.split("/").map(encodeURIComponent).join("/")}`;

const refused = (status: 404 | 413 | 503, words: string) => new Response(said(words), { status, headers: { ...PAGE, "Content-Security-Policy": FILE_POLICY } });

/**
 * A file that could not be read. Refused by a root helper that is older than this daemon, it is that, and the way out:
 * said as "not there", a page the agent had just written read as one it never made.
 */
function notRead(why: ReadUnderWhy, isPage: boolean): Response {
  if (why === "too-large") return refused(413, isPage ? "This page is too large to open here." : "This file is too large to open here: a file of an artifact is at most 25 MB.");
  return why === "refused" && helperBehindSaid() ? refused(503, HELPER_BEHIND) : refused(404, NOT_THERE);
}

/** A page of the folder, as it is served this way: under the policy of `how`, with the folder as its one source. */
function page(opened: Opened, html: string, sources: readonly string[]): Response {
  const known = opened.known();
  if (opened.how !== "edit") return new Response(asPage(hidden(html, known)), { headers: { ...PAGE, "Content-Security-Policy": pagePolicy(opened.how, sources) } });
  const nonce = randomHex(24);
  const masked = (words: string) => hidden(words, known) !== words;
  const forEditing = forEdit(html, (rest) => `<script nonce="${nonce}">${editScript(opened.channel ?? "")}</script>\n${hidden(rest, known)}`, masked);
  return new Response(forEditing, { headers: { ...PAGE, "Content-Security-Policy": pagePolicy("edit", sources, nonce) } });
}

/**
 * One file of an opened folder, by what its address says after the ticket (`rest`, as sent), read by a page that has
 * `sources` as its folder's address.
 */
export async function serveFile(opened: Opened, rest: string, sources: readonly string[]): Promise<Response> {
  const parts = partsOf(rest);
  if (!parts) return refused(404, NOT_THERE);
  const type = TYPES[/\.([a-z0-9]+)$/i.exec(parts.at(-1)!)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream";
  const isPage = type.startsWith("text/html");
  const read = await opened.folder.read(parts, isPage ? PAGE_MAX : FILE_MAX);
  if ("why" in read) return notRead(read.why, isPage);
  if (isPage) return page(opened, text(read.bytes), sources);
  // A stored secret by its value alone: a rule that knows a credential's shape would rewrite a library's own code.
  const words = /^text\/|json|svg/.test(type);
  const body = words ? maskSecrets(text(read.bytes), egressValues(opened.known()), { whole: true }) : new Uint8Array(read.bytes);
  return new Response(body, { headers: { "Content-Type": type, "Cache-Control": "private, no-store", "Content-Security-Policy": FILE_POLICY, "Access-Control-Allow-Origin": "*" } });
}

/** What an address says after `prefix`, as it was sent: a URL read as one would have folded its `..` away first. */
export function restOf(url: string, prefix: string): string | null {
  const path = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)/i.exec(url)?.[1] ?? "";
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

export function mountArtifactFiles(app: Hono, publicUrl: () => string): void {
  app.get(`${FOLDER_PATH}/:ticket/*`, async (c) => {
    const ticket = c.req.param("ticket");
    const opened = folderOf(ticket);
    const prefix = `${FOLDER_PATH}/${ticket}/`;
    const rest = restOf(c.req.url, prefix);
    if (!opened || rest === null) return refused(404, NOT_THERE);
    // A page answers only a frame, as a preview does: in a tab it would draw at the dashboard's own address.
    const away = /\.html?$/i.test(rest) ? framedOnly(c, opened.home) : null;
    return away ?? (await serveFile(opened, rest, folderSources(c.req.raw, publicUrl(), prefix)));
  });
}
