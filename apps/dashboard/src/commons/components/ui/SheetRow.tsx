/**
 * A row of a sheet that lists what is done from it (a conversation's More on a phone): its mark in a tile, its name,
 * what it is now under the name, and a chevron where it opens a panel of its own. A finger's height, the whole row
 * pressed. A `Link` takes the same look with `SHEET_ROW` and `RowBody`.
 */

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/commons/lib/utils";

export const SHEET_ROW = "flex min-h-[52px] w-full items-center gap-3 rounded-[14px] px-2.5 py-1.5 text-left transition-colors hover:bg-base-content/[0.06] disabled:opacity-50";

export function RowBody({ icon, title, detail, opens = false }: { icon: ReactNode; title: string; detail?: ReactNode; /** It opens a panel of its own. */ opens?: boolean }) {
  return (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-base-content/[0.06]" aria-hidden="true">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[15px] font-semibold">{title}</span>
        {detail ? <span className="truncate text-[12.5px] text-base-content/65">{detail}</span> : null}
      </span>
      {opens ? <ChevronRight size={16} className="shrink-0 text-base-content/50" aria-hidden="true" /> : null}
    </>
  );
}

export function SheetRow({ icon, title, detail, opens, className, ...button }: { icon: ReactNode; title: string; detail?: ReactNode; opens?: boolean; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cn(SHEET_ROW, className)} {...button}>
      <RowBody icon={icon} title={title} detail={detail} {...(opens ? { opens } : {})} />
    </button>
  );
}
