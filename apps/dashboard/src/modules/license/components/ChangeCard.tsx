/** Community becoming Pro: how far it is, or what it stopped at. The daemon does it, so the page can be left. */

import { CheckCircle2, Circle, Loader2, RotateCw } from "lucide-react";
import type { LicenseChange } from "@nouride/wire";
import { Card, ErrorNote } from "@/commons/components/ui/ui";
import { Details } from "@/commons/components/ui/Details";
import { ProgressBar } from "@/commons/components/ui/ProgressBar";
import { cn } from "@/commons/lib/utils";
import type { LicenseActions } from "../use-license";
import { CONTACT, failedSaid } from "../words";

const STEPS = [
  { step: "downloading", title: "Downloading Pro" },
  { step: "installing", title: "Checking it, and putting it in place" },
  { step: "restarting", title: "Restarting, once nothing is running" },
] as const;

export function ChangeCard({ change }: { change: LicenseChange }) {
  const now = STEPS.findIndex(({ step }) => step === change.step);
  return (
    <Card title="Changing to Pro" description="Your agents, chats, files and settings stay as they are. You can leave this page: it goes on by itself.">
      <ol className="space-y-4">
        {STEPS.map(({ step, title }, at) => (
          <li key={step} className="flex gap-3" aria-current={at === now ? "step" : undefined}>
            {at < now ? (
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />
            ) : at === now ? (
              <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-secondary" aria-hidden="true" />
            ) : (
              <Circle size={16} className="mt-0.5 shrink-0 text-base-content/25" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <p className={cn("text-sm", at === now ? "font-medium text-base-content" : "text-base-content/65")}>{title}</p>
              {at === now && step === "downloading" && change.percent !== null && (
                <div className="flex items-center gap-3">
                  <ProgressBar done={change.percent} total={100} label="Downloaded" className="max-w-sm" />
                  <span className="font-mono text-xs tabular-nums text-base-content/65">{change.percent}%</span>
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** `again`: the license still holds, so trying once more is all there is to do. */
export function FailedCard({ failed, again }: { failed: NonNullable<LicenseChange["failed"]>; again: LicenseActions["change"] | null }) {
  return (
    <Card title="Nouride did not change to Pro" className="border-warning/40 bg-warning/5">
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-base-content/80">
          {failedSaid(failed.what)} If it stops here again, write to{" "}
          <a className="link" href={`mailto:${CONTACT}`}>
            {CONTACT}
          </a>
          .
        </p>
        {again && (
          <button type="button" className="btn btn-primary btn-sm gap-2" disabled={again.isPending} onClick={() => again.mutate()}>
            <RotateCw size={14} className={again.isPending ? "animate-spin" : undefined} aria-hidden="true" /> Try again
          </button>
        )}
        <ErrorNote error={again?.error} />
        <Details>
          <p>{failed.detail}</p>
        </Details>
      </div>
    </Card>
  );
}
