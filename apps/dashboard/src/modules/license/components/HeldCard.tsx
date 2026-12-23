/** The license this Nouride has: where it stands, whose it is, and what its owner can do with it from here. */

import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BadgeCheck, CircleAlert, ExternalLink, Loader2 } from "lucide-react";
import type { LicenseHeld, LicenseStatus } from "@nouride/wire";
import { Card, ErrorNote } from "@/commons/components/ui/ui";
import { ToggleRow } from "@/commons/components/ui/ToggleRow";
import { applianceApi } from "@/commons/lib/api.appliance";
import { ago } from "@/commons/lib/format";
import { cn } from "@/commons/lib/utils";
import type { LicenseActions } from "../use-license";
import { buildSaid, CONTACT, heldSaid, moveSaid, wantsNew, type Said } from "../words";
import { GetLicense } from "./GetLicense";
import { Row } from "./Row";

const TONES: Record<Said["tone"], string> = { good: "badge-success", warn: "badge-warning", plain: "badge-ghost" };

export function HeldCard({ license, status, actions }: { license: LicenseHeld; status: LicenseStatus; actions: LicenseActions }) {
  const { badge, tone, said, write } = heldSaid(license, status.edition);
  const Icon = tone === "good" ? BadgeCheck : tone === "warn" ? CircleAlert : Loader2;
  const holds = license.kind === "server" && (license.state === "active" || license.state === "pending");

  return (
    <Card
      title="Your license"
      actions={
        <span className={cn("badge badge-soft gap-1.5 font-mono font-medium", TONES[tone])}>
          <Icon size={13} className={tone === "plain" ? "animate-spin" : undefined} aria-hidden="true" /> {badge}
        </span>
      }
    >
      <div className="space-y-5">
        <p className="text-sm leading-relaxed text-base-content/80">
          {said}
          {write && (
            <>
              {" "}
              {write}{" "}
              <a className="link" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              .
            </>
          )}
        </p>

        {(license.owner || license.id) && (
          <dl>
            {license.owner && (
              <Row label="Licensed to">
                {license.owner.name ? <span className="font-medium">{license.owner.name}</span> : null}
                {license.owner.name ? <span className="text-base-content/65"> · {license.owner.email}</span> : license.owner.email}
              </Row>
            )}
            {license.kind === "server" && <Row label="This machine">{status.machine}</Row>}
            {license.id && (
              <Row label="License">
                <span className="font-mono text-xs">{license.id}</span>
              </Row>
            )}
            {license.checkedAt !== null && <Row label="Last checked">{ago(license.checkedAt)}</Row>}
          </dl>
        )}

        {/* On Community the card that says what Pro adds is under this one, and leads there. */}
        {status.edition === "pro" && wantsNew(license) && <GetLicense status={status} />}
        {license.kind === "box" && (
          <Link to="/box" className="btn btn-outline btn-sm">
            Open My Box
          </Link>
        )}
        {status.edition === "community" && license.state === "active" && !status.unreachable && <GoPro status={status} change={actions.change} />}
        {holds && license.automaticUpdates !== null && <AutomaticUpdates on={license.automaticUpdates} after={() => void actions.license.refetch()} />}
        {holds && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-base-content/[0.06] pt-5">
            <p className="max-w-xl text-xs leading-relaxed text-base-content/65">{moveSaid(status.edition)}</p>
            <a href={license.libraryUrl} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm gap-2">
              Move to another machine <ExternalLink size={14} aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Community with a license and nothing under way: a build before Pro was put back, or an earlier try did not get there. */
function GoPro({ status, change }: { status: LicenseStatus; change: LicenseActions["change"] }) {
  const held = buildSaid(status.build, status.targets);
  if (held) {
    return (
      <div className="space-y-2.5">
        <p className="text-sm leading-relaxed text-base-content/80">{held}</p>
        {status.build === "update_first" && (
          <Link to="/update" className="btn btn-primary btn-sm">
            Open Update
          </Link>
        )}
      </div>
    );
  }
  if (status.change?.failed) return null;
  return (
    <div className="space-y-3">
      <button type="button" className="btn btn-primary btn-sm gap-2" disabled={change.isPending} onClick={() => change.mutate()}>
        {change.isPending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />} Change to Pro
      </button>
      <p className="text-xs text-base-content/65">Everything on this Nouride stays as it is, and it restarts once, when nothing is running.</p>
      <ErrorNote error={change.error} />
    </div>
  );
}

function AutomaticUpdates({ on, after }: { on: boolean; after: () => void }) {
  const save = useMutation({ mutationFn: applianceApi.boxSetAutomaticUpdates, onSuccess: after });
  return (
    <div className="space-y-3">
      <ToggleRow
        label="Install updates automatically"
        hint="Overnight, between 2 and 5 in the morning, and only while nobody is using this Nouride. If a new version does not start properly, the one before it comes back."
        checked={save.isPending ? save.variables : on}
        disabled={save.isPending}
        onChange={(next) => save.mutate(next)}
      />
      <ErrorNote error={save.error} />
    </div>
  );
}
