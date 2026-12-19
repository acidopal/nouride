/**
 * Share, in the one side panel (`ArtifactSide`): what a guest link would carry, how long it lasts, an optional password,
 * where it will be, and Create link. The press is the person's yes: the link is made at once by the daemon, with
 * nothing asked of the agent and no second question. A refusal is shown in the daemon's own words with the form as it
 * was typed. Below are the page's live links (`ShareLinks`). A person who may only read the page sees what goes and the
 * live links, and no form.
 */

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import type { ArtifactShareLink, ArtifactShares } from "@nouride/wire";
import { CopyButton } from "@/commons/components/ui/CopyButton";
import { PasswordInput } from "@/commons/components/ui/PasswordInput";
import { Spinner } from "@/commons/components/ui/Spinner";
import { useShownMutation } from "@/commons/hooks/use-shown-mutation";
import { api } from "@/commons/lib/api";
import { DOCS_URL } from "@/commons/lib/docs";
import { cn } from "@/commons/lib/utils";
import { ArtifactSide } from "./ArtifactSide";
import { ShareGoes } from "./ShareGoes";
import { endDate, ShareLinks, TAP } from "./ShareLinks";
import { useShares } from "./use-shares";

const FIELD = "w-full min-h-11 rounded-xl border border-base-content/15 bg-base-100 px-3 text-base sm:min-h-10 sm:text-sm";
const SEND_APART = "Send the password apart from the link.";
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;

const daysWord = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** The link just made, to copy now: where it ends, and that its password goes by another road than the link. */
function Made({ link }: { link: ArtifactShareLink }) {
  const part = useRef<HTMLElement>(null);
  // Made from the form at the panel's end, which a phone's panel is scrolled to: the link comes into view.
  useEffect(() => {
    part.current?.scrollIntoView({ block: "nearest" });
  }, [link.id]);
  return (
    <section ref={part} data-share-part="made" role="status" className="flex flex-col gap-2 rounded-2xl border border-success/30 bg-success/10 p-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-success">
        <Check className="size-4" aria-hidden="true" /> The link is ready
      </p>
      {/* One line, the whole address in its title: broken over three lines beside Copy, it read as a block of code. */}
      <p className="truncate rounded-xl bg-base-100 px-3 py-2.5 font-mono text-[13px]" title={link.url} data-share-made-url="">
        {link.url}
      </p>
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-[13px] text-base-content/80">
          Ends {endDate(link.expiresAt)}.{link.password ? ` ${SEND_APART}` : ""}
        </p>
        <CopyButton text={link.url} className={`${TAP} btn-primary shrink-0 gap-1`} />
      </div>
    </section>
  );
}

function Days({ days, value, onChange }: { days: number[]; value: number; onChange: (days: number) => void }) {
  return (
    <section data-share-part="days" className="flex flex-col gap-1.5">
      <h3 id="share-days" className="text-sm font-semibold">
        How long
      </h3>
      <div role="radiogroup" aria-labelledby="share-days" className="grid grid-cols-3 gap-1.5">
        {days.map((one) => (
          <button
            key={one}
            type="button"
            role="radio"
            aria-checked={one === value}
            onClick={() => onChange(one)}
            className={cn("min-h-11 rounded-xl border text-sm font-medium sm:min-h-10", one === value ? "border-secondary bg-secondary/10 text-secondary" : "border-base-content/15 bg-base-100 text-base-content/75")}
          >
            {daysWord(one)}
          </button>
        ))}
      </div>
    </section>
  );
}

function Address({ publicUrl }: { publicUrl: string | null }) {
  return (
    <section data-share-part="address" className="text-[13px] leading-snug text-base-content/80">
      {publicUrl ? (
        <p>
          The link will be at <span className="font-mono break-all text-base-content">{publicUrl}/s/artifacts/…</span>, with its own code at the end.
        </p>
      ) : (
        <p role="note">
          This server has no public address yet, so a link would lead nowhere. Whoever runs the server can set one.{" "}
          <a className="link" href={`${DOCS_URL}/docs/manual/dashboard/#a-link-for-a-guest`} target="_blank" rel="noreferrer">
            How
          </a>
        </p>
      )}
    </section>
  );
}

function Form({ agentId, path, data, reload, onMade }: { agentId: string; path: string; data: ArtifactShares; reload: () => void; onMade: (link: ArtifactShareLink) => void }) {
  const [days, setDays] = useState(data.days.includes(7) ? 7 : (data.days[0] ?? 7));
  const [password, setPassword] = useState("");
  // Two presses in one frame both see an idle button: the mutation's own pending state is drawn after the first.
  const pressed = useRef(false);
  const create = useShownMutation({
    mutationFn: () => api.shareArtifact({ agent: agentId, path, days, ...(password ? { password } : {}) }),
    onSuccess: (made) => {
      setPassword("");
      if (made.link) onMade(made.link);
      reload();
    },
  });
  const press = () => {
    if (pressed.current) return;
    pressed.current = true;
    create.mutate(undefined, { onSettled: () => (pressed.current = false) });
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (data.publicUrl) press();
      }}
    >
      <Days days={data.days} value={days} onChange={setDays} />
      <section data-share-part="password" className="flex flex-col gap-1.5">
        <label htmlFor="share-password" className="text-sm font-semibold">
          Password <span className="font-normal text-base-content/65">(optional)</span>
        </label>
        <PasswordInput id="share-password" className={FIELD} value={password} minLength={MIN_PASSWORD} maxLength={MAX_PASSWORD} autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} />
        <p className="text-[13px] leading-snug text-base-content/65">
          At least {MIN_PASSWORD} characters. A guest types it before the page opens. {SEND_APART}
        </p>
      </section>
      <Address publicUrl={data.publicUrl} />
      {create.isError ? (
        <p role="alert" className="text-[13px] text-error" data-share-refusal="">
          {create.error.message}
        </p>
      ) : null}
      <button type="submit" className={`${TAP} btn-primary w-full`} disabled={!data.publicUrl || create.isPending}>
        {create.isPending ? <Spinner /> : null}
        {create.isPending ? "Creating the link" : "Create link"}
      </button>
    </form>
  );
}

export function SharePanel({ agentId, path, version, runs, canWrite, onClose }: { agentId: string; path: string; /** The page's own version: what a copy would carry is read again when it changes. */ version?: string | number; /** A page of HTML, whose copy still runs: a note, a PDF, a picture or a video only shows. */ runs: boolean; canWrite: boolean; onClose: () => void }) {
  const shares = useShares(agentId, path, version);
  const [made, setMade] = useState<ArtifactShareLink | null>(null);
  const { data } = shares;
  return (
    <ArtifactSide title="Share" note="Give someone a link to a copy of this page." onClose={onClose}>
      <div className="flex flex-col gap-5 px-4 pb-4">
        {shares.loading ? <Spinner /> : null}
        {shares.failed ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-[13px] text-error">
            <p>{shares.failed}</p>
            <button type="button" className={`${TAP} btn-outline`} onClick={() => void shares.reload()}>
              Try again
            </button>
          </div>
        ) : null}
        {data ? (
          <>
            {made && data.links.some((one) => one.id === made.id) ? <Made link={made} /> : null}
            <ShareGoes goes={data.goes} runs={runs} />
            {canWrite ? <Form agentId={agentId} path={path} data={data} reload={() => void shares.reload()} onMade={setMade} /> : null}
            <ShareLinks links={data.links} canWrite={canWrite} reload={() => void shares.reload()} />
          </>
        ) : null}
      </div>
    </ArtifactSide>
  );
}
