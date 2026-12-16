/**
 * The pages a guest link answers with, written here whole: the page around a shared artifact (a thin band with its
 * title and when the link ends, then the artifact in a frame), the page that asks for the link's password, and the one
 * answer for a link that is not there.
 *
 * They are served at the dashboard's own address, where a signed-in member's browser sends the session's cookie. So
 * none of them runs a script, and every word that came from an agent or a person (a title, a file's name) is written
 * as text (`text`), cut to a length. Their policy is in `shellPolicy`: nothing loads but the frame's own address.
 */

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
  "main{margin:auto;max-width:26rem;padding:24px}main h1{font-size:20px;margin:0 0 8px}main p{color:#6b645c;margin:0 0 16px}",
  "label{display:block;font-weight:600;margin-bottom:6px}",
  "input{width:100%;min-height:44px;padding:8px 12px;border:1px solid #cfc8bf;border-radius:10px;font:inherit}",
  "button{margin-top:12px;min-height:44px;padding:0 20px;border:0;border-radius:999px;background:#1f1b16;color:#fff;font:inherit;font-weight:600}",
  ".wrong{color:#b42318;font-weight:600}",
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
  "@media (pointer:coarse){.src>summary{min-height:44px}}",
  "@media (max-width:720px){.panel{position:fixed;left:0;top:auto;bottom:0;width:100%;height:60dvh;border-left:0;border-top:1px solid #e6e1da}}",
].join("");

const page = (nonce: string, title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${text(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body>${body}</body></html>`;

/** A day as a guest reads it, in UTC: `22 Dec 2026`. */
const dayOf = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The page around a shared artifact. `frame` is the address of the artifact's page in this visit; `sources` is its
 * Sources as markup made here (`artifact-guest-sources.ts`), read only, where the artifact names any.
 */
export function shellPage(input: { nonce: string; title: string; expiresAt: number; frame: string; sources?: { html: string; files: number } }): string {
  const sources = input.sources ? `<details class="src"><summary>Sources${input.sources.files > 0 ? ` · ${input.sources.files}` : ""}</summary><div class="panel">${input.sources.html}</div></details>` : "";
  const band = `<header class="band"><strong>${text(input.title)}</strong><span>A page an AI agent made, shared with Nouride. This link ends ${text(dayOf(input.expiresAt))}.</span>${sources}</header>`;
  return page(input.nonce, input.title, `${band}<iframe sandbox="allow-scripts" credentialless referrerpolicy="no-referrer" title="${text(input.title)}" src="${text(input.frame, FRAME_MOST)}"></iframe>`);
}

/** The page that asks for a link's password. It says nothing of the artifact behind it. */
export function passwordPage(input: { nonce: string; action: string; wrong: boolean }): string {
  const wrong = input.wrong ? '<p class="wrong" role="alert">That password is not right.</p>' : "";
  const form = `<form method="post" action="${text(input.action, 200)}"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="off" maxlength="200" required autofocus><button type="submit">Open</button></form>`;
  return page(input.nonce, "A shared page", `<main><h1>This page has a password</h1><p>Whoever sent you the link has it.</p>${wrong}${form}</main>`);
}

/** The one answer for a link that is unknown, ended or revoked: the same words, whichever it is. */
export const GONE_PAGE = page("", "Not there", "<main><h1>This link is not there</h1><p>It has ended, or its address is not right. Ask whoever sent it for a new one.</p></main>").replace(/<style nonce="">[^<]*<\/style>/, "");

/**
 * The policy of a guest link's own pages: no script at all, the page's one style by its nonce, and a frame only from
 * the visit's own address (`frames`, as a policy names it). The password's form posts to its own address.
 */
export function shellPolicy(nonce: string, frames: readonly string[], form: boolean): string {
  return [
    "default-src 'none'",
    "script-src 'none'",
    `style-src 'nonce-${nonce}'`,
    "img-src data:",
    "connect-src 'none'",
    `frame-src ${frames.join(" ") || "'none'"}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    `form-action ${form ? "'self'" : "'none'"}`,
    "require-trusted-types-for 'script'",
  ].join("; ");
}
