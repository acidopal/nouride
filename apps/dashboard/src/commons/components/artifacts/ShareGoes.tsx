/**
 * What a guest link of an artifact carries, in the Share panel (`SharePanel`): a copy of the page as it is now, which
 * still runs and fetches nothing outside its own files; its data files, each with its size, readable by whoever has the
 * link; and the files that stay behind, each with why. The files and sizes are the daemon's answer; the one line for
 * the files that are not data adds their sizes as the daemon gave them.
 */

import type { ArtifactShares } from "@nouride/wire";
import { formatBytes } from "@/commons/lib/format";

export function ShareGoes({ goes }: { goes: ArtifactShares["goes"] }) {
  const data = goes.files.filter((file) => file.path.startsWith("data/"));
  const rest = goes.files.filter((file) => !file.path.startsWith("data/"));
  return (
    <section data-share-part="goes" className="flex flex-col gap-2.5">
      <h3 className="text-sm font-semibold">What goes</h3>
      <p className="text-[13px] leading-snug text-base-content/80">
        A copy of this page as it is now. What you change after this is not in it. It still runs, and it fetches nothing from outside its own files.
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
          {data.length > 0 ? "And " : "With it: "}
          {rest.length} other {rest.length === 1 ? "file" : "files"} of the page, {formatBytes(rest.reduce((sum, file) => sum + file.bytes, 0))}.
        </p>
      ) : null}
      {goes.left.length > 0 ? (
        <div className="text-[13px] leading-snug" data-share-left="">
          <p className="font-medium">These stay behind</p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {goes.left.map((file) => (
              <li key={file.path} className="text-base-content/65">
                <span className="font-mono text-[12px] break-all">{file.path}</span>: {file.why}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
