/**
 * Which files of an agent's folder are an artifact's pages, and which page of an artifact is its first. Asked by every
 * place that takes a path for an artifact: the conversation's pointer and a step's card (`pipeline/active-artifact.ts`),
 * who may open one (`control/artifact-place.ts`), the way to it in a chat app (`pipeline/page-links.ts`), a guest link
 * (`artifact-guest.ts`) and, through `GET /artifacts/about`, the dashboard, which holds no rule of its own.
 *
 * A page is drawn as what its name says: an HTML page in its frame, markdown as words, a CSV or a TSV as a table, and
 * a picture, a video, a sound and a PDF as the files views draw them (`mediaOf`, their one list). An HTML page may sit
 * anywhere under `artifacts/`, as it always could. A page of any other kind sits loose in `artifacts/` or directly in
 * its artifact's folder: one level down are the folders of what a page loads (`assets/`, `data/`, `lib/`), where a
 * picture or a data file is a page's own and not a page. And a picture, a video or a sound directly beside an HTML
 * page is what that page shows (`<img src="logo.png">`), so it is a page only in a folder that holds no HTML page.
 */

import { listDir, statFile } from "@nouride/runtime";
import type { ArtifactPageKind } from "@nouride/wire";
import { mediaOf } from "./control/system-files.ts";

export type PageKind = ArtifactPageKind;

/** The picture on an artifact's card (`control/routes/artifacts.ts`): the dashboard's own, never a page. */
export const CARD_PICTURE = "preview.png";

/** What a file of that name is drawn as where it is a page; null for a name no page has. */
export function pageKind(name: string): PageKind | null {
  if (/\.html?$/i.test(name)) return "html";
  if (/\.(?:md|markdown)$/i.test(name)) return "markdown";
  if (/\.[ct]sv$/i.test(name)) return "table";
  return mediaOf(name)?.kind ?? null;
}

/** What a file is a page as by where it is and what it is called, before what is beside it is looked at. */
function placed(path: string): PageKind | null {
  const parts = path.split("/");
  const name = parts.at(-1)!;
  if (parts[0] !== "artifacts" || parts.length < 2 || name.startsWith(".")) return null;
  const kind = pageKind(name);
  if (kind === "html") return kind;
  return kind && parts.length <= 3 && name !== CARD_PICTURE ? kind : null;
}

/** A picture, a video or a sound in an artifact's folder, which an HTML page beside it would be showing. */
const shownByAPage = (kind: PageKind, path: string): boolean => (kind === "picture" || kind === "video" || kind === "audio") && path.split("/").length === 3;
const holdsHtml = (names: readonly string[]): boolean => names.some((name) => pageKind(name) === "html");

/**
 * `path`, in the agent's folder `own`, as a page of one of its artifacts: what it is drawn as, or null where it is
 * none. Asked of a file that is not there yet, it answers by what is beside it now.
 */
export function pageIn(own: string, path: string): PageKind | null {
  const kind = placed(path);
  if (!kind || !shownByAPage(kind, path)) return kind;
  const beside = listDir(`${own}/${path.split("/").slice(0, -1).join("/")}`).filter((entry) => entry.isFile);
  return holdsHtml(beside.map((entry) => entry.name)) ? null : kind;
}

/** An artifact's folder in its agent's, from one of its pages: `artifacts/<name>`; a page loose in `artifacts/` is its own. */
export function artifactOf(path: string): string {
  const parts = path.split("/");
  return parts.length > 2 ? parts.slice(0, 2).join("/") : path;
}

/**
 * The first page among pages of one artifact, given in the order they were written: its `index.html`, else its
 * `index.md`, else the first written. Null for none.
 */
export function firstPage(pages: readonly string[]): string | null {
  const named = (name: string) => pages.find((page) => page === `${artifactOf(page)}/${name}`);
  return named("index.html") ?? named("index.md") ?? pages[0] ?? null;
}

/** A page as a listing gives it: where it is, what it is drawn as, and when it was last written. */
export interface PageFound {
  path: string;
  kind: PageKind;
  changedAt: number;
}

/**
 * The pages under `rel` of the agent's folder `own`, by name: three folders deep under `artifacts/` at most, no link
 * followed, nothing in a folder whose name starts with a dot, `most` of them at most.
 */
export function pagesUnder(own: string, rel: string, most: number): PageFound[] {
  const found: PageFound[] = [];
  const walk = (at: string, depth: number) => {
    const entries = listDir(`${own}/${at}`).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const html = holdsHtml(entries.filter((entry) => entry.isFile).map((entry) => entry.name));
    for (const entry of entries) {
      if (found.length >= most) return;
      const path = `${at}/${entry.name}`;
      if (entry.isDirectory && depth < 3 && !entry.name.startsWith(".")) walk(path, depth + 1);
      const kind = entry.isFile ? placed(path) : null;
      if (kind && !(html && shownByAPage(kind, path))) found.push({ path, kind, changedAt: statFile(`${own}/${path}`)?.mtimeMs ?? 0 });
    }
  };
  walk(rel, rel.split("/").length);
  return found;
}

/** The most pages one artifact is paged through. A choice. */
const PAGES_MOST = 50;

/**
 * The pages of the artifact that `page` is one of, its first page first and the rest by name. Which was written first
 * is read from when each was last written: a folder says no more. A page loose in `artifacts/` is the only one of its
 * artifact.
 */
export function pagesWith(own: string, page: string): PageFound[] {
  const folder = artifactOf(page);
  if (folder === page) {
    const [kind, stat] = [pageIn(own, page), statFile(`${own}/${page}`)];
    return kind && stat && !stat.isDirectory ? [{ path: page, kind, changedAt: stat.mtimeMs }] : [];
  }
  const pages = pagesUnder(own, folder, PAGES_MOST);
  const first = firstPage([...pages].sort((a, b) => a.changedAt - b.changedAt).map((one) => one.path));
  return [...pages.filter((one) => one.path === first), ...pages.filter((one) => one.path !== first)];
}
