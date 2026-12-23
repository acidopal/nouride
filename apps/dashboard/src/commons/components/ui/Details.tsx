/**
 * What is technical by nature, for whoever runs the server: a command, a path, a version, the server's own error.
 * Closed by default under one word, so the page above it says what a person needs in everyday words and the rest is
 * one click away (0.8.19, "the dashboard in plain words": its readers are not technical).
 *
 * The dashboard's word inventory (`scripts/dashboard-words.ts`) reads what is inside one of these as for the server's
 * admin, and `plain-dashboard.test.ts` lets a command, a path or an internal word through here and nowhere else.
 */

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/commons/lib/utils";

/** `open`: opened by the page, where a sentence above it points here (a failure "whoever runs this server can see why under Details"). */
export function Details({ children, className, open }: { children: ReactNode; className?: string; open?: boolean }) {
  return (
    <details className={cn("text-xs", className)} open={open || undefined}>
      <summary className="text-base-content/65 hover:text-base-content cursor-pointer select-none max-sm:py-2">Details</summary>
      <div className="text-base-content/70 mt-1.5 space-y-1.5 break-words">{children}</div>
    </details>
  );
}

/**
 * The same as a part of its own, at the foot of a page about one thing: a row across it at a finger's height, saying
 * what it holds. Drawn only once it is opened, so what it asks the daemon for is not asked for before.
 */
export function TechnicalDetails({ children, className }: { children: ReactNode; className?: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className={cn("group", className)} onToggle={(event) => event.currentTarget.open && setOpened(true)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl text-sm font-semibold text-base-content/65 select-none hover:text-base-content [&::-webkit-details-marker]:hidden">
        Technical details
        <ChevronDown size={18} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      {opened ? children : null}
    </details>
  );
}
