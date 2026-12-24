/**
 * Nouride Pro, for a Community that has none: what it adds, and the way to it from this machine.
 *
 * What it adds is what the two builds differ in and nothing else: what both have is not a reason to buy one. Where Pro
 * could not run here the button that leads to a purchase is not there, and the card says why in its place.
 */

import { Link } from "@tanstack/react-router";
import { ExternalLink, MessagesSquare, ShieldCheck, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { LicenseStatus } from "@nouride/wire";
import { Card } from "@/commons/components/ui/ui";
import { DOCS_URL } from "@/commons/lib/docs";
import { buildSaid, wantsNew } from "../words";

const ADDS: { icon: typeof Users; title: string; body: string }[] = [
  { icon: Users, title: "An account for each person", body: "Your family or your team sign in with a name and a password of their own." },
  { icon: MessagesSquare, title: "Everyone's own chats", body: "Each person sees their own chats, automations and missions. An admin can look at everyone's." },
  { icon: ShieldCheck, title: "A role for each", body: "Say who runs everything, who looks after the agents day to day, and who only looks." },
];

export function ProCard({ status }: { status: LicenseStatus }) {
  const held = buildSaid(status.build, status.targets);
  const toBuy = status.build === "available" && status.install !== "home_app" && wantsNew(status.license);
  return (
    <Card title="Nouride Pro" description="For a family or a team that shares one Nouride.">
      <div className="space-y-6">
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {ADDS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-3 sm:flex-col">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary/10 text-secondary">
                <Icon size={18} aria-hidden="true" />
              </span>
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-base-content">{title}</p>
                <p className="text-xs leading-relaxed text-base-content/65">{body}</p>
              </div>
            </li>
          ))}
        </ul>

        {held ? (
          <Note>
            <p>{held}</p>
            {status.build === "update_first" && (
              <Link to="/update" className="btn btn-primary btn-sm">
                Open Update
              </Link>
            )}
          </Note>
        ) : (
          <ByInstall status={status} />
        )}

        {toBuy && status.product && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <a href={status.product.url} target="_blank" rel="noreferrer" className="btn btn-primary gap-2">
              Get Pro <ExternalLink size={15} aria-hidden="true" />
            </a>
            <p className="text-xs text-base-content/65">
              Opens the Nouverse Vault. {status.install === "self" ? "Come back to this page once you have it." : "The license is then in your Nouverse Library."}
            </p>
          </div>
        )}
        {toBuy && !status.product && <p className="text-sm text-base-content/65">Pro is not on sale just now.</p>}
      </div>
    </Card>
  );
}

/** How a license becomes Pro on this kind of machine, where that is not this page's to do. */
function ByInstall({ status }: { status: LicenseStatus }) {
  switch (status.install) {
    case "self":
      return null;
    case "home_app":
      return (
        <Note>
          <p>This Nouride runs inside Nouride Home, which brings its own. Pro is not part of Nouride Home yet.</p>
        </Note>
      );
    case "container":
      return (
        <Note>
          <p>
            This Nouride runs in a container, and Pro does not: it is put on the machine itself, and goes on with everything you have here. Whoever runs this server moves
            it once, with a code for the license from your Nouverse Library.
          </p>
          <a className="link inline-flex items-center text-sm max-sm:min-h-8" href={`${DOCS_URL}/docs/deployment/docker/#moving-to-pro`} target="_blank" rel="noreferrer">
            How it is moved
          </a>
        </Note>
      );
    case "by_hand":
      return (
        <Note>
          <p>
            Nouride cannot put Pro in place by itself here. Whoever runs this server does it once, with the command your Nouverse Library shows beside the license's code,
            and everything on this Nouride stays.
          </p>
          <a className="link inline-flex items-center text-sm max-sm:min-h-8" href={status.libraryUrl} target="_blank" rel="noreferrer">
            Open your Library
          </a>
        </Note>
      );
  }
}

function Note({ children }: { children: ReactNode }) {
  return <div className="space-y-2.5 rounded-xl border border-base-content/10 bg-base-200/40 p-4 text-sm leading-relaxed text-base-content/80">{children}</div>;
}
