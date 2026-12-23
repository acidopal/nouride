/**
 * Taking a license here, two ways: through the owner's Nouverse account, or with a code from their Library. And while
 * the first is waited for, the code to look for there.
 */

import { useState } from "react";
import { ExternalLink, KeyRound, Loader2, UserRound } from "lucide-react";
import type { LicenseConnect, LicenseStatus } from "@nouride/wire";
import { Card, ErrorNote, Field } from "@/commons/components/ui/ui";
import { CopyButton } from "@/commons/components/ui/CopyButton";
import { cn } from "@/commons/lib/utils";
import type { LicenseActions } from "../use-license";
import { connectSaid, takeTitle } from "../words";

/** `main`: nothing else on the page is the main action, so connecting an account is. */
export function TakeCard({ status, actions, main }: { status: LicenseStatus; actions: LicenseActions; main: boolean }) {
  const { connect, code } = actions;
  const [typed, setTyped] = useState("");
  const busy = connect.isPending || code.isPending;
  const over = status.connect?.state;

  return (
    <Card
      title={takeTitle(status.license)}
      description={
        status.edition === "community"
          ? "This Nouride then changes to Pro by itself. Your agents, chats, files and settings stay as they are, and it restarts once, when nothing is running."
          : "Nothing on this Nouride changes, and nothing restarts."
      }
    >
      <div className="space-y-5">
        {over && over !== "waiting" && <p className="text-sm text-warning">{connectSaid[over]}</p>}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <div className="space-y-3">
            <Way icon={UserRound} title="With your Nouverse account" body="Sign in at Nouverse and choose the license there." />
            <button type="button" className={cn("btn btn-sm gap-2", main ? "btn-primary" : "btn-outline")} disabled={busy} onClick={() => connect.mutate()}>
              {connect.isPending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />} Connect Nouverse account
            </button>
          </div>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (typed.trim() && !busy) code.mutate(typed.trim());
            }}
          >
            <Way icon={KeyRound} title="With a code" body="From your Nouverse Library. Each code works once." />
            <Field label="License code">
              <input
                className="input w-full rounded-xl font-mono text-sm"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={64}
              />
            </Field>
            <button type="submit" className="btn btn-outline btn-sm gap-2" disabled={busy || !typed.trim()}>
              {code.isPending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />} Enter license code
            </button>
          </form>
        </div>
        <ErrorNote error={code.error ?? connect.error} />
      </div>
    </Card>
  );
}

function Way({ icon: Icon, title, body }: { icon: typeof KeyRound; title: string; body: string }) {
  return (
    <div className="space-y-0.5">
      <p className="flex items-center gap-2 text-sm font-semibold text-base-content">
        <Icon size={15} className="shrink-0 text-secondary" aria-hidden="true" /> {title}
      </p>
      <p className="text-xs leading-relaxed text-base-content/65">{body}</p>
    </div>
  );
}

/** The code is typed there by hand, so an address someone else sent can never bring one along. */
export function ConnectCard({ connect, machine, actions }: { connect: LicenseConnect; machine: string; actions: LicenseActions }) {
  const { stop } = actions;
  const until = new Date(connect.expiresAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return (
    <Card title="Connect your Nouverse account" description="On this device or on your phone.">
      <div className="space-y-6">
        <ol className="space-y-5">
          <Step n={1} title="Open Nouverse and sign in">
            <a href={connect.url} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm gap-2">
              Open Nouverse <ExternalLink size={14} aria-hidden="true" />
            </a>
          </Step>
          <Step n={2} title="Enter this code there">
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-xl border border-base-content/10 bg-base-200/60 px-4 py-2 font-mono text-2xl font-semibold tracking-widest text-base-content">{connect.userCode}</span>
              <CopyButton text={connect.userCode} />
            </div>
          </Step>
          <Step n={3} title={`Choose the license for this machine, ${machine}`} />
        </ol>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-base-content/[0.06] pt-4">
          <p role="status" className="flex items-center gap-2 text-xs text-base-content/65">
            <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden="true" />
            This page goes on by itself. The code works until {until}.
          </p>
          <button type="button" className="btn btn-ghost btn-sm" disabled={stop.isPending} onClick={() => stop.mutate()}>
            Stop
          </button>
        </div>
        <ErrorNote error={stop.error} />
      </div>
    </Card>
  );
}

function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary/10 font-mono text-xs font-semibold text-secondary">
        {n}
      </span>
      <div className="min-w-0 space-y-2.5 pt-0.5">
        <p className="text-sm font-medium text-base-content">{title}</p>
        {children}
      </div>
    </li>
  );
}
