/**
 * The policy a page an agent wrote is served under, by how it is served. One function: a second place that built a
 * policy for a page patched the first one's text, and a word changed in one was a hole in the other.
 *
 * In every way the page runs with no origin of its own (`sandbox allow-scripts`, never `allow-same-origin`), so the
 * session's cookie, the dashboard's storage and the page around it are not its to read; it cannot send a form, change
 * its base, or be framed by another site. What it may load is what is written in it and the files of its own folder,
 * named by their address (`folderSources`), never `'self'`: under `'self'` a page's `fetch` could ask the daemon's
 * API, which answers at the same address. The internet and a CDN are in no list.
 *
 * A policy holds what a page loads and fetches, and nothing else. A script can still open a WebRTC connection to a
 * server it names, which is a lookup and a few packets a policy never sees (a browser that knows no `webrtc`
 * directive ignores one). So what a page holds, a script in it can send out a little at a time: a page holds its own
 * folder and nothing of the daemon's.
 *
 * - **preview**: the page runs: its own scripts, inline and from its folder, and its fetches of its folder. It may
 *   save a file to the person's computer (`allow-downloads`): one of its folder, or one its script made (a table it
 *   exports). Saved is all: the browser opens nothing it saves, and the page reads nothing back.
 * - **edit**: only the engine's script runs, by its nonce; the page's own do not, so nothing moves under an edit and
 *   nothing is fetched. Its styles, pictures, fonts and sound still come from its folder: it looks as it did.
 * - **guest**: a shared copy, opened by somebody with no account. The preview's, to the letter: a guest is given no
 *   more than a member, and the page that ran for the one runs for the other.
 *
 * A page with no folder (an `html` block of a reply, a file of Nouride's files) is the preview's with no source but
 * the page itself: it loads and fetches nothing, and saves nothing.
 */

export type Served = "preview" | "edit" | "guest";

/** What a nonce is made of: nothing else is written into a policy as one. */
const NONCE = /^[0-9a-f]{16,96}$/;

export function pagePolicy(how: Served, folder: readonly string[] = [], nonce?: string): string {
  if (how === "edit" && !(nonce && NONCE.test(nonce))) throw new Error("a page is served for editing with a nonce");
  const from = (...always: string[]) => [...always, ...folder].join(" ") || "'none'";
  return [
    how !== "edit" && folder.length > 0 ? "sandbox allow-scripts allow-downloads" : "sandbox allow-scripts",
    "default-src 'none'",
    `script-src ${how === "edit" ? `'nonce-${nonce}'` : from("'unsafe-inline'")}`,
    `style-src ${from("'unsafe-inline'")}`,
    `img-src ${from("data:")}`,
    `font-src ${from("data:")}`,
    `media-src ${from("data:")}`,
    `connect-src ${how === "edit" ? "'none'" : from()}`,
    "form-action 'none'",
    "frame-ancestors 'self'",
    "base-uri 'none'",
  ].join("; ");
}

/**
 * A file of a page's folder that is not a page (a script, a stylesheet, a data file, a picture): opened by itself in a
 * tab it is nobody and runs nothing, an SVG's script included, and no page frames it.
 */
export const FILE_POLICY = "sandbox; default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * A PDF of a folder, which may be a page of its artifact: drawn by the browser's own reader in a frame of this
 * origin's pages (the dashboard's, a guest link's), and of nothing else. No `sandbox`: a browser's reader does not
 * start in one. It runs nothing of the file against the page around it, and `nosniff` holds the answer to the type
 * it is sent as, so nothing but a PDF is ever framed under this.
 */
export const PDF_POLICY = "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

/** A host as a policy takes one: a name or an IPv4 address, with a port or without. Nothing else is written into one. */
const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,252}[a-z0-9])?(?::\d{1,5})?$/;

/**
 * A folder's address as a policy names it: `path` (it ends with `/`, so it takes every file under it) at each host the
 * browser may have used. A policy takes no path without a host, and behind a reverse proxy the `Host` this daemon sees
 * is not always the browser's: so the proxy's `X-Forwarded-Host`, the request's own host and `public_url`'s are each
 * named, under both schemes. Every one of them is this daemon's address and none takes more than the folder; a header
 * a client sets changes only the answer that client gets. An address a policy cannot name (an IPv6 literal) is left
 * out, and the page then loads what is written in it alone.
 */
export function folderSources(request: Request, publicUrl: string, path: string): string[] {
  const hosts = new Set<string>();
  const add = (host: string | null | undefined) => {
    const named = host?.trim().toLowerCase();
    if (named && HOST.test(named)) hosts.add(named);
  };
  const hostOf = (url: string) => {
    try {
      return new URL(url).host;
    } catch {
      return null;
    }
  };
  add(request.headers.get("x-forwarded-host")?.split(",")[0]);
  add(request.headers.get("host"));
  add(hostOf(request.url));
  add(hostOf(publicUrl));
  if (!/^\/[A-Za-z0-9/_-]+\/$/.test(path)) return [];
  return [...hosts].flatMap((host) => [`http://${host}${path}`, `https://${host}${path}`]);
}
