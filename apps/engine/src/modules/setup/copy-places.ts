/**
 * What may be copied from one agent's private folder into another's (`agent-copies.ts`), read on the names alone: the
 * site and the account of a sign-in, a place in a private folder, and which files of a browser's profile go.
 *
 * What runs by itself is never copied. An agent's private folder is its commands' home, so a hidden file or folder at
 * its top, and `bin`, are read or run by its shell and its programs unasked: a copy there would run as the agent that
 * got it. A program's own login under `.config` is one of those, and is signed in to by each agent for itself.
 */

import { isAbsolute, join, relative, resolve } from "@nouride/runtime";
import { privateWorkspace } from "@nouride/persona";

/** The file a coding CLI reads as its instructions in the folder it works in. */
const INSTRUCTIONS: ReadonlySet<string> = new Set(["AGENTS.md", "CLAUDE.md", "GEMINI.md"]);
/** Where the browser skill keeps a sign-in: a profile a person signed in on, or a login saved from a session. */
export const KEPT_LOGINS = ["browser/profiles", "browser/state"];

/** A site by its host name, from an address or a name: `https://www.x.com/login` is `x.com`. Null where it is neither. */
export function siteOf(given: string): string | null {
  const text = given.trim().toLowerCase();
  // An address holds none; one read out of it would name another site than the words did.
  if (/\s/.test(text)) return null;
  try {
    const { hostname, username } = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`);
    const host = hostname.replace(/^www\./, "").replace(/\.$/, "");
    return !username && /^[a-z0-9.-]{1,253}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** Whether two sites are one, or one is a part of the other: `mail.example.com` and `example.com`. */
export function sameSite(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/**
 * An account as a person knows it: a handle, an address, a name. On one line and of letters, digits and what such names
 * hold, so that it adds no words of its own to the question it is named in.
 */
export function accountOf(given: string): string | null {
  const text = given.trim();
  return /^(?=.*[\p{L}\p{N}])[\p{L}\p{N}@_+][\p{L}\p{N}@._+-]{0,63}$/u.test(text) ? text : null;
}

/** Whether two names are one account's: `@Nouride_AI` and `nouride_ai`. */
export function sameAccount(a: string, b: string): boolean {
  const plain = (account: string) => account.toLowerCase().replace(/^@/, "");
  return plain(a) === plain(b);
}

/** The agent whose private folder a full path is in, and the path in it; null for any other path. */
export function privatePathOf(workspaceDir: string, path: string): { agentId: string; place: string } | null {
  const parts = isAbsolute(path) ? relative(join(workspaceDir, "private"), resolve(path)).split("/") : [".."];
  return parts[0] === ".." || parts[0] === "" ? null : { agentId: parts[0]!, place: parts.slice(1).join("/") };
}

/** `given` as a place in the agent's private folder, its parts joined with `/`; null where it is none, or is the folder itself. */
export function placeIn(workspaceDir: string, agentId: string, given: string): string | null {
  const root = privateWorkspace(workspaceDir, agentId);
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(given)) return null;
  const place = relative(root, resolve(root, given.trim().replace(/^~\//, "")));
  return place === "" || place.startsWith("..") || isAbsolute(place) ? null : place;
}

/** Whether what is at a place would run or be obeyed by itself as the agent whose folder it is in. */
export function runsByItself(place: string): boolean {
  const top = place.split("/")[0]!;
  return top.startsWith(".") || top === "bin" || INSTRUCTIONS.has(place);
}

/** Whether one place is the other, or holds it. */
export function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** Whether a sign-in is at a place, by where the browser skill keeps them: asked for by its site, never as files. */
export function holdsLogins(place: string): boolean {
  return KEPT_LOGINS.some((kept) => overlaps(place, kept));
}

/** A browser's profile, by what Chromium keeps at its top. */
function isProfile(files: readonly string[]): boolean {
  return files.some((file) => file === "Local State" || /^Default\/(?:Preferences|Cookies|Network\/Cookies)$/.test(file));
}

/** What Chromium makes again by itself, by the folder it is in: its caches, and a site's own worker with what it kept. */
const CACHES = /(?:^|\/)(?:Cache|Code Cache|GPUCache|Dawn[^/]*|Gr(?:Shader|aphite)[^/]*|ShaderCache|Shared Dictionary|Service Worker|Crashpad|BrowserMetrics|Safe Browsing[^/]*|blob_storage)\//;

/**
 * What Chromium keeps of the person rather than of a site, by the name each file starts with: the passwords, the cards
 * and the form fields it saved, and the pages that were looked at.
 */
const PERSONS = /^(?:(?:Account )?Login Data|(?:Account )?Web Data|(?:Media )?History|Visited Links|Top Sites|Shortcuts|Favicons)/;
/** And the extensions with what they keep. */
const EXTENSIONS = /^(?:Local |Sync )?Extension/;

/**
 * The files of a sign-in that go to the agent given a copy. Of a browser's profile: what keeps it signed in, and nothing
 * it runs. Beside the profile's own folders (`Default`, `Profile 1`) Chromium keeps programs it fetched and links to
 * programs on the machine (`WidevineCdm`, `NativeMessagingHosts`), and in them its extensions: a copy of those would run
 * in the other agent's name. What it saved of the person's is not that sign-in and stays too, and so do its caches and
 * its locks, which it makes again. What is no browser's profile goes whole.
 */
export function signInFiles(files: string[]): string[] {
  if (!isProfile(files)) return files;
  return files.filter((file) => {
    if (file === "Local State" || file === "Last Version") return true;
    const inside = /^(?:Default|Profile \d+)\/(.+)$/.exec(file)?.[1];
    return inside !== undefined && !EXTENSIONS.test(inside) && !PERSONS.test(inside) && !CACHES.test(file) && !/(?:^|\/)LOCK$/.test(file);
  });
}
