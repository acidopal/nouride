/**
 * The pages a guest link answers with: the page around a shared artifact (a thin band with its title and when the
 * link ends, then the artifact's page as what it is: a frame, a picture, a player), written here whole, and the page
 * that asks for the link's password and
 * the one answer for a link that is not there, which are Nouride's own page (`nouride-page.ts`).
 *
 * They are served at the dashboard's own address, where a signed-in member's browser sends the session's cookie. So
 * none of them runs a script, and every word that came from an agent or a person (a title, a file's name) is written
 * as text (`text`), cut to a length. Their policy is in `shellPolicy`: nothing loads but the frame's own address.
 */

import type { PageKind } from "./artifact-pages.ts";
import { nouridePage } from "./nouride-page.ts";

/** Where guest links are. */
export const GUEST_PATH = "/s/artifacts";
/** The frame's address is the server's own: the link, the visit and the page's name, which a file system holds to 255 bytes, each written as three characters at most. */
const FRAME_MOST = 1024;

export const text = (words: string, most = 160, lines = false): string =>
  [...words.replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, " ")]
    .slice(0, most)
    .join("")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const STYLE = [
  "*{box-sizing:border-box}html,body{height:100%;margin:0}",
  "body{display:flex;flex-direction:column;font:15px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f4f1;color:#1f1b16}",
  ".band{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;padding:10px 16px;background:#fff;border-bottom:1px solid #e6e1da}",
  ".band strong{font-size:15px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".band span{color:#6b645c;font-size:13px}",
  "iframe{flex:1;min-height:0;width:100%;border:0;background:#fff}",
  // A picture, a video or a sound: in the middle of what is left under the band, never larger than it.
  ".shown{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:16px}.shown img,.shown video{max-width:100%;max-height:100%;border-radius:12px}.shown audio{width:min(36rem,100%)}",
  ".keep{margin-left:auto;display:flex;align-items:center;min-height:32px;padding:0 14px;border:1px solid #cfc8bf;border-radius:999px;font-weight:600;font-size:13px;color:inherit;text-decoration:none}.keep+.src{margin-left:0}",
  // Sources: a pill in the band; open, a panel over the page's right side from the band's own lower edge down
  // (however many lines the band takes), or over the page's lower part on a phone.
  ".src{margin-left:auto}.src>summary{list-style:none;cursor:pointer;display:flex;align-items:center;min-height:32px;padding:0 14px;border:1px solid #cfc8bf;border-radius:999px;font-weight:600;font-size:13px}",
  ".src>summary::-webkit-details-marker{display:none}.src[open]>summary{background:#1f1b16;border-color:#1f1b16;color:#fff}",
  ".panel{position:absolute;z-index:1;right:0;top:100%;height:calc(100dvh - 100%);width:min(26rem,100vw);overflow:auto;padding:12px 16px 24px;background:#fff;border-left:1px solid #e6e1da;font-size:13px}",
  ".panel h2{font-size:13px;margin:16px 0 6px}.panel .note{color:#6b645c;margin:6px 0}.panel ul{margin:6px 0;padding-left:18px}",
  ".panel details,.panel .entry{border:1px solid #e6e1da;border-radius:12px;margin:0 0 6px;padding:0 12px}.panel .entry{padding:10px 12px}",
  ".panel details>summary{cursor:pointer;display:flex;flex-wrap:wrap;gap:2px 10px;align-items:center;min-height:44px;padding:6px 0}.panel summary span,.panel .entry span{color:#6b645c;display:block}",
  ".panel pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f4f1;border-radius:10px;padding:10px;margin:0 0 12px;font:12.5px/1.5 ui-monospace,monospace}",
  ".table{overflow:auto;max-height:16rem;margin-bottom:6px}.panel table{border-collapse:collapse;font-size:12px}.panel th,.panel td{border-bottom:1px solid #e6e1da;padding:4px 8px;text-align:left;white-space:nowrap}",
  "@media (pointer:coarse){.src>summary,.keep{min-height:44px}}",
  "@media (max-width:720px){.panel{position:fixed;left:0;top:auto;bottom:0;width:100%;height:60dvh;border-left:0;border-top:1px solid #e6e1da}}",
].join("");

const page = (nonce: string, title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${text(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body>${body}</body></html>`;

/** A day as a guest reads it, in UTC: `22 Dec 2026`. */
const dayOf = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** What a guest's frame adds to a page's address to be given the page drawn (`artifact-guest-words.ts`), not the file as written. */
export const DRAWN = "drawn";

/**
 * The artifact's page as what it is. An HTML page runs in a frame with no origin of its own; markdown and a table are
 * a page the daemon draws of them, in a frame that runs nothing; a PDF is the browser's own reader's, which starts in
 * no sandbox; a picture, a video and a sound are the page's own elements.
 */
function shown(kind: PageKind, title: string, frame: string): string {
  const [named, src] = [`title="${text(title)}"`, text(frame, FRAME_MOST)];
  switch (kind) {
    case "html":
      return `<iframe sandbox="allow-scripts allow-downloads" credentialless referrerpolicy="no-referrer" ${named} src="${src}"></iframe>`;
    case "markdown":
    case "table":
      return `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" credentialless referrerpolicy="no-referrer" ${named} src="${src}?${DRAWN}"></iframe>`;
    case "pdf":
      return `<iframe referrerpolicy="no-referrer" ${named} src="${src}"></iframe>`;
    case "picture":
      return `<div class="shown"><img alt="${text(title)}" src="${src}"></div>`;
    case "video":
      return `<div class="shown"><video controls playsinline preload="metadata" src="${src}"></video></div>`;
    case "audio":
      return `<div class="shown"><audio controls preload="metadata" src="${src}"></audio></div>`;
  }
}

/**
 * The page around a shared artifact. `frame` is the address of the artifact's page in this visit, `kind` what that
 * page is drawn as and `name` its file's; `sources` is its Sources as markup made here (`artifact-guest-sources.ts`),
 * read only, where the artifact names any. A page that is a file to keep (anything but HTML) has Download in the band.
 */
export function shellPage(input: { nonce: string; title: string; expiresAt: number; frame: string; kind: PageKind; name: string; sources?: { html: string; files: number } }): string {
  const sources = input.sources ? `<details class="src"><summary>Sources${input.sources.files > 0 ? ` · ${input.sources.files}` : ""}</summary><div class="panel">${input.sources.html}</div></details>` : "";
  const keep = input.kind === "html" ? "" : `<a class="keep" href="${text(input.frame, FRAME_MOST)}" download="${text(input.name, 255)}">Download</a>`;
  const band = `<header class="band"><strong>${text(input.title)}</strong><span>A page an AI agent made, shared with Nouride. This link ends ${text(dayOf(input.expiresAt))}.</span>${keep}${sources}</header>`;
  return page(input.nonce, input.title, `${band}${shown(input.kind, input.title, input.frame)}`);
}

/** The page that asks for a link's password. It says nothing of the artifact behind it. */
export function passwordPage(input: { action: string; wrong: boolean }): string {
  const wrong = input.wrong ? '<p class="wrong" role="alert">That password is not right.</p>' : "";
  const form = `<form method="post" action="${text(input.action, 200)}"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="off" maxlength="200" required autofocus><button class="go" type="submit">Open</button></form>`;
  return nouridePage({ title: "A shared page", pose: "security", body: `<h1>This page has a password</h1><p>Whoever sent you the link has it.</p>${wrong}${form}` });
}

/** The one answer for a link that is unknown, ended or revoked: the same words, whichever it is. */
export const GONE_PAGE = nouridePage({ title: "Not there", pose: "lost", body: "<h1>This link is not there</h1><p>It has ended, or its address is not right. Ask whoever sent it for a new one.</p>" });

/**
 * The policy of a guest link's own pages: no script at all, the band's style by its nonce and Nouride's page's
 * stylesheet, cat and faces from this address, and a frame, a video or a sound only from the visit's own address
 * (`frames`, as a policy names it). The password's form posts to its own address.
 */
export function shellPolicy(nonce: string, frames: readonly string[], form: boolean): string {
  return [
    "default-src 'none'",
    "script-src 'none'",
    `style-src 'nonce-${nonce}' 'self'`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'none'",
    `media-src ${frames.join(" ") || "'none'"}`,
    `frame-src ${frames.join(" ") || "'none'"}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    `form-action ${form ? "'self'" : "'none'"}`,
    "require-trusted-types-for 'script'",
  ].join("; ");
}
