/**
 * The guest links an artifact has live, in the Share panel (`SharePanel`): each with who made it and when, when it ends,
 * whether it asks for a password, how often it was opened, and Copy and Revoke. Revoke asks once, in the dashboard's
 * own question, and the row goes when the daemon has ended the link. A link's address is shown only by its last
 * characters here: Copy gives the whole of it. Everything is the daemon's answer; nothing is counted here.
 */

import type { ArtifactShareLink } from "@nouride/wire";
import { CopyButton } from "@/commons/components/ui/CopyButton";
import { useConfirm } from "@/commons/components/ui/confirm";
import { useShownMutation } from "@/commons/hooks/use-shown-mutation";
import { api } from "@/commons/lib/api";
import { ago } from "@/commons/lib/format";

/** The size of a Copy or a Revoke on this panel: a finger's height on a phone. */
export const TAP = "btn min-h-11 rounded-xl sm:min-h-9";

export const endDate = (at: number) => new Date(at).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });

const opened = (n: number) => (n === 0 ? "never opened" : `opened ${n === 1 ? "once" : `${n} times`}`);

function Row({ link, canWrite, onRevoke, busy }: { link: ArtifactShareLink; canWrite: boolean; onRevoke: () => void; busy: boolean }) {
  return (
    <li data-share-link={link.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-base-content/10 bg-base-100 px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-40 text-[13px] leading-snug">
        <p className="font-medium">
          Made {ago(link.createdAt)} by {link.createdBy}
        </p>
        <p className="font-mono text-base-content/65" data-share-tail="">
          …{link.url.slice(-8)}
        </p>
        <p className="text-base-content/65">
          Ends {endDate(link.expiresAt)} · {link.password ? "password" : "no password"} · {opened(link.opened)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <CopyButton text={link.url} className={`${TAP} btn-ghost gap-1`} />
        {canWrite ? (
          <button type="button" className={`${TAP} btn-ghost text-error`} disabled={busy} onClick={onRevoke}>
            Revoke
          </button>
        ) : null}
      </div>
    </li>
  );
}

export function ShareLinks({ links, canWrite, reload }: { links: ArtifactShareLink[]; canWrite: boolean; reload: () => void }) {
  const { ask, dialog } = useConfirm();
  const revoke = useShownMutation({
    mutationFn: (id: string) => api.revokeArtifactShare(id),
    // A link already ended is gone from the list the same way: the list is read again either way.
    onSettled: () => reload(),
  });
  if (links.length === 0) return null;
  return (
    <section data-share-part="links" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">Live links for this page</h3>
      <ul className="flex flex-col gap-2">
        {links.map((link) => (
          <Row
            key={link.id}
            link={link}
            canWrite={canWrite}
            busy={revoke.isPending && revoke.variables === link.id}
            onRevoke={() => {
              void ask({ title: "Revoke this link?", body: "This link will open nothing. Its copy is removed.", confirmLabel: "Revoke" }).then((yes) => {
                if (yes) revoke.mutate(link.id);
              });
            }}
          />
        ))}
      </ul>
      {revoke.isError ? (
        <p role="alert" className="text-[13px] text-error">
          {revoke.error.message}
        </p>
      ) : null}
      {dialog}
    </section>
  );
}
