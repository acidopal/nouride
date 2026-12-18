/**
 * The one panel of an artifact's page: Sources and Share open in it, one at a time, so the page has one place where
 * more of itself is read or done. From a laptop's width it is a column of its own width at the page's right, not a
 * modal and not a popover: the page stays in view and in reach beside it. Below that it is the phone's one sheet
 * (`Sheet`), with its grab line, its shade and its swipe: a block of its own under the page was a third kind of sheet,
 * flat at the window's foot, closed by nothing a thumb looks for.
 */

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { ICON_BUTTON } from "@/commons/components/floating-chat/FloatingPanel";
import { Sheet } from "@/commons/components/ui/Sheet";
import { useLaptop } from "@/commons/hooks/use-wide";

export function ArtifactSide({ title, note, onClose, children }: { title: string; /** One line under the title: what the panel is for. */ note?: string; onClose: () => void; children: ReactNode }) {
  const laptop = useLaptop();
  if (!laptop) {
    return (
      <Sheet open onClose={onClose} label={title} title={<Named title={title} note={note} sheet />}>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2" data-artifact-side="" data-artifact-side-body="">
          {children}
        </div>
      </Sheet>
    );
  }
  return (
    <aside aria-label={title} data-artifact-side="" className="flex min-h-0 w-[26rem] min-w-0 shrink-0 flex-col border-l border-base-content/10 bg-base-100">
      <div className="flex items-start gap-2 px-4 pt-3.5 pb-2">
        <div className="min-w-0 flex-1">
          <Named title={title} note={note} />
        </div>
        <button type="button" onClick={onClose} aria-label={`Close ${title}`} className={ICON_BUTTON} data-artifact-side-close="">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" data-artifact-side-body="">{children}</div>
    </aside>
  );
}

/** Its name, in the sheet's head in the sheet's own letters, and the line under it. */
function Named({ title, note, sheet = false }: { title: string; note: string | undefined; sheet?: boolean }) {
  return (
    <>
      <h2 className={sheet ? "truncate font-display text-lg font-medium tracking-tight" : "text-lg leading-tight font-medium"}>{title}</h2>
      {note ? <p className="mt-1 text-[13px] leading-snug text-base-content/65">{note}</p> : null}
    </>
  );
}
