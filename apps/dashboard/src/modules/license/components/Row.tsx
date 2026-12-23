import type { ReactNode } from "react";

/** One thing about the license: its name, and what it is. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-base-content/[0.06] py-2.5 last:border-0">
      <dt className="font-mono text-xs font-semibold uppercase tracking-wider text-base-content/65">{label}</dt>
      <dd className="text-right text-sm text-base-content [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
