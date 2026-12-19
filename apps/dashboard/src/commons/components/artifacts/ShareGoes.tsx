/**
 * What a guest link of an artifact carries, in the Share panel (`SharePanel`): a copy of the page as it is now, which
 * still runs and fetches nothing outside its own files where it is a page of HTML (`runs`: said of a PDF or a picture,
 * it described a page that was not there); its data files, each with its size, readable by whoever has the
 * link; and the files that stay behind, each with why. The files and sizes are the daemon's answer; the one line for
 * the files that are not data adds their sizes as the daemon gave them. A reason more than three files share is said
 * once, its first two files named and the rest counted: a check's twelve pictures were twelve lines of one sentence.
 */

import type { ArtifactShares } from "@nouride/wire";
import { formatBytes } from "@/commons/lib/format";

/** How many files one reason names each by itself, before it names two and counts the rest. */
const EACH = 3;

/** The files that stay, by why, in the daemon's order. */
function byWhy(left: ArtifactShares["goes"]["left"]): [why: string, paths: string[]][] {
  const groups = new Map<string, string[]>();
  for (const file of left) groups.set(file.why, [...(groups.get(file.why) ?? []), file.path]);
  return [...groups];
}

/**
 * The files that are not data, said as the page and what else: the page is one of them, so "2 other files" for a page
 * and its one script counted the page as another file of itself.
 */
function restWords(count: number, after: boolean): string {
  const others = count - 1;
  const page = after ? "the page" : "The page";
  return others === 0 ? page : `${page} and ${others} other ${others === 1 ? "file" : "files"}`;
}

export function ShareGoes({ goes, runs }: { goes: ArtifactShares["goes"]; runs: boolean }) {
  const data = goes.files.filter((file) => file.path.startsWith("data/"));
  const rest = goes.files.filter((file) => !file.path.startsWith("data/"));
  const name = (path: string) => <span className="font-mono text-[12px] break-all">{path}</span>;
  return (
    <section data-share-part="goes" className="flex flex-col gap-2.5">
      <h3 className="text-sm font-semibold">What goes</h3>
      <p className="text-[13px] leading-snug text-base-content/80" data-share-copy="">
        A copy of this page as it is now. What you change after this is not in it.{runs ? " It still runs, and it fetches nothing from outside its own files." : ""}
      </p>
      <p className="text-[13px] text-base-content/65" data-share-total="">
        {goes.files.length} {goes.files.length === 1 ? "file" : "files"}, {formatBytes(goes.bytes)} in all.
      </p>
      {data.length > 0 ? (
        <div className="rounded-2xl bg-warning/10 px-3 py-2.5 text-[13px] leading-snug" data-share-data="">
          <p className="font-medium">These data files go too. Anyone who has the link can read them.</p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {data.map((file) => (
              <li key={file.path} className="flex flex-wrap justify-between gap-x-3 font-mono text-[12px]">
                <span className="min-w-0 break-all">{file.path}</span>
                <span className="shrink-0 text-base-content/65">{formatBytes(file.bytes)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {rest.length > 0 ? (
        <p className="text-[13px] text-base-content/65" data-share-rest="">
          {data.length > 0 ? "Besides them: " : ""}
          {restWords(rest.length, data.length > 0)}, {formatBytes(rest.reduce((sum, file) => sum + file.bytes, 0))}.
        </p>
      ) : null}
      {goes.left.length > 0 ? (
        <div className="text-[13px] leading-snug" data-share-left="">
          <p className="font-medium">These stay behind</p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {byWhy(goes.left).flatMap(([why, paths]) =>
              paths.length > EACH
                ? [
                    <li key={why} className="text-base-content/65" data-left-files={paths.length}>
                      {name(paths[0]!)}, {name(paths[1]!)} and {paths.length - 2} more: {why}
                    </li>,
                  ]
                : paths.map((path) => (
                    <li key={path} className="text-base-content/65">
                      {name(path)}: {why}
                    </li>
                  )),
            )}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
