/**
 * The one panel beside an artifact's page, under it on a phone: Sources and Share open in it, one at a time, so the
 * page has one place where more of itself is read or done. Not a modal and not a popover: the page stays in view and in
 * reach beside it. From a laptop's width it is a column of its own width at the page's right; below that it is a block
 * under the page that stops at 60% of the screen and scrolls inside itself, so the page keeps a usable height above it.
 * There the chat's field stands at the screen's foot over the panel's end: what scrolls ends above it, by the height the
 * field says for what must keep clear of it (`--toast-lift`), so the panel's last button is never under the field.
 */

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { ICON_BUTTON } from "@/commons/components/floating-chat/FloatingPanel";

export function ArtifactSide({ title, note, onClose, children }: { title: string; /** One line under the title: what the panel is for. */ note?: string; onClose: () => void; children: ReactNode }) {
  return (
    <aside aria-label={title} data-artifact-side="" className="flex min-h-0 min-w-0 shrink-0 flex-col border-t border-base-content/10 bg-base-100 max-lg:max-h-[60dvh] lg:w-[26rem] lg:border-l lg:border-t-0">
      <div className="flex items-start gap-2 px-4 pt-3.5 pb-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-medium">{title}</h2>
          {note ? <p className="mt-1 text-[13px] leading-snug text-base-content/65">{note}</p> : null}
        </div>
        <button type="button" onClick={onClose} aria-label={`Close ${title}`} className={ICON_BUTTON} data-artifact-side-close="">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto max-lg:scroll-pb-[var(--toast-lift,0px)] max-lg:pb-[var(--toast-lift,0px)]" data-artifact-side-body="">{children}</div>
    </aside>
  );
}
