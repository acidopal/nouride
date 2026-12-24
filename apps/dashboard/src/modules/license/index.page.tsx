/**
 * License: the license this Nouride has, and how it gets one.
 *
 * One card says where things stand, and the rest is what can be done about it here. Community is shown what Pro adds,
 * where to have it, and the two ways to put a license to use; a Pro without one the same without the pitch, as it has
 * what a license would bring it; a licensed one whose the license is and how it is moved. While Community changes to
 * Pro that is all there is to see, and what a machine cannot do is said where its button would have been.
 */

import { RefreshCw } from "lucide-react";
import type { LicenseStatus } from "@nouride/wire";
import { Card, EmptyState, ErrorNote, PageHeader } from "@/commons/components/ui/ui";
import { CardLoading } from "@/commons/components/ui/Skeleton";
import { isAdmin, useMe } from "@/commons/lib/session";
import { ChangeCard, FailedCard } from "./components/ChangeCard";
import { GetLicense } from "./components/GetLicense";
import { HeldCard } from "./components/HeldCard";
import { ProCard } from "./components/ProCard";
import { ConnectCard, TakeCard } from "./components/TakeCard";
import { useLicense, type LicenseActions } from "./use-license";
import { hasRoom, wantsNew } from "./words";

export default function LicensePage() {
  const admin = isAdmin(useMe().data ?? null);
  const actions = useLicense(admin);
  const { license, again } = actions;

  if (!admin) {
    return (
      <div className="space-y-6">
        <PageHeader title="License" />
        <Card>
          <EmptyState pose="searching" title="For an admin" description="Which license this Nouride has, and whose it is, are an admin's to look at." />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="License"
        description="The license this Nouride has, and how it gets one."
        actions={
          license.data && atRest(license.data) ? (
            <button type="button" className="btn btn-ghost btn-sm gap-2" disabled={again.isPending} onClick={() => again.mutate()}>
              <RefreshCw size={14} className={again.isPending ? "animate-spin" : undefined} aria-hidden="true" /> Check again
            </button>
          ) : undefined
        }
      />
      {license.isPending && (
        <>
          <CardLoading lines={4} />
          <CardLoading lines={3} />
        </>
      )}
      <ErrorNote error={license.data ? again.error : license.error} />
      {license.data && <Standing status={license.data} actions={actions} />}
    </div>
  );
}

/** Nothing moves here by itself, and no card asks for the same: then the page can be told to ask Nouverse again. */
const atRest = ({ change, connect, unreachable }: LicenseStatus): boolean => !unreachable && connect?.state !== "waiting" && (!change || change.step === "failed");

function Standing({ status, actions }: { status: LicenseStatus; actions: LicenseActions }) {
  const { license, change, connect, unreachable } = status;
  if (change && change.step !== "failed") return <ChangeCard change={change} />;

  const room = hasRoom(license);
  if (room && connect?.state === "waiting") return <ConnectCard connect={connect} machine={status.machine} actions={actions} />;

  const community = status.edition === "community";
  // Community takes one where it can become Pro by itself; a Pro is what a license is for already.
  const takes = room && !unreachable && (!community || (status.install === "self" && status.build === "available"));
  // Where there is one to bring back, that is the main thing to do, and what Pro adds is not news to its owner.
  const buys = status.product !== null && wantsNew(license);
  const pitch = room && community && !unreachable && (wantsNew(license) || !takes);
  return (
    <>
      {change?.failed && <FailedCard failed={change.failed} again={license?.state === "active" && status.build === "available" && !unreachable ? actions.change : null} />}
      {unreachable && <Unreachable known={license !== null} again={actions.again} />}
      {license && <HeldCard license={license} status={status} actions={actions} />}
      {pitch && <ProCard status={status} />}
      {license === null && !community && <NoLicense status={status} />}
      {takes && <TakeCard status={status} actions={actions} main={!buys} />}
    </>
  );
}

/** A Pro with no license: it has everything Pro is, so what is said is what a license does for it. */
function NoLicense({ status }: { status: LicenseStatus }) {
  return (
    <Card title="This Nouride has no license">
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-base-content/80">It runs Pro, and everything on it works. A license is what brings it Pro updates.</p>
        <GetLicense status={status} />
      </div>
    </Card>
  );
}

function Unreachable({ known, again }: { known: boolean; again: LicenseActions["again"] }) {
  return (
    <Card title="Nouverse could not be reached" className="border-warning/40 bg-warning/5">
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-base-content/80">
          {known ? "What is shown here is what was known before." : "It says whether there is a Pro for this machine, and it gives out the licenses."} Check this machine's
          internet connection, then try again.
        </p>
        <button type="button" className="btn btn-primary btn-sm gap-2" disabled={again.isPending} onClick={() => again.mutate()}>
          <RefreshCw size={14} className={again.isPending ? "animate-spin" : undefined} aria-hidden="true" /> Try again
        </button>
      </div>
    </Card>
  );
}
