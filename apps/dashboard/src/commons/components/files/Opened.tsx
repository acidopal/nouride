/**
 * A file opened by its address (`openFile`), drawn as what it is: a picture, a video, a sound and a PDF as `Shown.tsx`
 * draws them, markdown as a page (or as its source), a CSV or a TSV as a table, any other words as code in its colours, and a page of HTML an
 * agent wrote in the preview's sandboxed frame. One drawing for the dashboard's preview page and for a conversation's
 * file open beside the chat.
 */

import type { ReactNode } from "react";
import { Scissors } from "lucide-react";
import { CodeBlock } from "@/commons/components/ui/CodeBlock";
import { Markdown } from "@/commons/components/ui/Markdown";
import { isMarkdown, languageOf } from "@/commons/lib/files/paths";
import { isTableFile } from "@/commons/lib/files/table";
import type { ViewedFile } from "@/commons/lib/view";
import { MediaShown } from "./Shown";
import { TableShown } from "./TableShown";

/** Said over a file whose words are longer than what was read. */
export function CutNote() {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-base-200/50 px-3 py-2 text-xs text-base-content/65" data-file-cut>
      <Scissors size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      This is the beginning of the file: it is longer than what is shown here. Download it to read all of it.
    </p>
  );
}

export function OpenedFile({ src, name, read, source = false, keep, fill = false }: { src: string; name: string; read: ViewedFile; /** A markdown file as its source. */ source?: boolean; /** The way to download it, as the main press where nothing else is offered. */ keep: (primary: boolean) => ReactNode; /** In a column of a fixed height, which a table fills. */ fill?: boolean }) {
  const page = isMarkdown(name);
  if (read.kind === "page") {
    // Somebody else's page: sandboxed here and by the daemon's own policy for this address, as `HtmlPreview` frames it.
    return <iframe src={src} title={`Preview of ${name}`} sandbox="allow-scripts" referrerPolicy="no-referrer" data-page className="h-[75dvh] w-full rounded-xl border border-base-content/10 bg-white lg:h-full" />;
  }
  if (read.kind !== "text") return <MediaShown kind={read.kind} src={src} name={name} keep={keep} />;
  if (isTableFile(name)) return <TableShown text={read.text ?? ""} cut={read.cut ?? false} keep={keep} fill={fill} />;
  if (page && !source) {
    return (
      <div className="rounded-xl border border-base-content/10 bg-base-100 p-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
        <Markdown source={read.text ?? ""} />
      </div>
    );
  }
  return <CodeBlock lang={page ? "markdown" : languageOf(name)} text={read.text ?? ""} />;
}
