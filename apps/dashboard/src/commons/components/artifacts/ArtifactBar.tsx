/**
 * An artifact's bar, thin, over the page: its name, and what a person does with it, in one order: Preview and Edit (two
 * modes of the page, Preview the one it opens in), Desktop/Phone, Sources, Share, then Full screen and Close. Full screen:
 * "← Chat" to the conversation it came from, the same, the way back beside the chat, and, while the page's chat is closed,
 * the button that opens it again (`PageChat`). On a phone the modes, Sources and Share stand in a row of their own under
 * the name, and the width switch is not drawn: the window is the phone's width. Sources and Share are drawn only where
 * the page gives them; no button changes the page by itself.
 */

import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Database, Maximize2, MessageCircle, Minimize2, MousePointer2, Play, Share2, X } from "lucide-react";
import { useWide } from "@/commons/hooks/use-wide";
import { cn } from "@/commons/lib/utils";
import { besideValue, type ArtifactAt } from "./beside";

const PILL = "btn btn-sm min-h-11 rounded-full border border-base-content/10 bg-base-100 font-medium sm:min-h-8";
const ROUND = "btn btn-sm btn-square min-h-11 min-w-11 rounded-xl border border-base-content/10 bg-base-100 sm:min-h-8 sm:min-w-8";

export interface BarActions {
  phone: boolean;
  setPhone: (phone: boolean) => void;
  /** Preview and Edit; absent for someone who only reads. */
  mode?: {
    editing: boolean;
    onSelect: (editing: boolean) => void;
    /** Edit waits, and why: said as its title. */
    editOff?: string | true;
    /** Preview waits (changes not saved), and why. */
    previewOff?: string;
  };
  /** The data files behind the page: the panel's button, with how many; absent where the page has none to show. */
  sources?: { count: number; open: boolean; onPress: () => void };
  /** Share's panel button, its label saying how it stands ("Share", "Shared · 2"). */
  share?: { label: string; open: boolean; onPress: () => void };
}

/** Desktop and Phone, one pressed. */
function Widths({ phone, setPhone }: Pick<BarActions, "phone" | "setPhone">) {
  const seg = (on: boolean) => cn("rounded-full px-3 py-1 text-sm font-medium transition-colors", on ? "bg-base-300 text-base-content" : "text-base-content/65 hover:text-base-content");
  return (
    <div className="flex rounded-full border border-base-content/10 bg-base-100 p-0.5" role="group" aria-label="Width">
      <button type="button" className={seg(!phone)} aria-pressed={!phone} onClick={() => setPhone(false)} data-width="desktop">
        Desktop
      </button>
      <button type="button" className={seg(phone)} aria-pressed={phone} onClick={() => setPhone(true)} data-width="phone">
        Phone
      </button>
    </div>
  );
}

/** Preview and Edit, one pressed: two modes of the page, not two buttons. */
function Modes({ mode }: { mode: NonNullable<BarActions["mode"]> }) {
  const seg = (on: boolean) => cn("inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium transition-colors disabled:opacity-50 sm:min-h-8", on ? "bg-base-300 text-base-content" : "text-base-content/65 hover:text-base-content");
  const editWhy = typeof mode.editOff === "string" ? mode.editOff : undefined;
  return (
    <div className="flex rounded-full border border-base-content/10 bg-base-100 p-0.5" role="group" aria-label="Mode" data-modes>
      <button type="button" className={seg(!mode.editing)} aria-pressed={!mode.editing} disabled={mode.editing && Boolean(mode.previewOff)} {...(mode.editing && mode.previewOff ? { title: mode.previewOff } : {})} onClick={() => mode.editing && mode.onSelect(false)} data-mode="preview">
        <Play size={14} aria-hidden="true" /> Preview
      </button>
      <button type="button" className={seg(mode.editing)} aria-pressed={mode.editing} disabled={!mode.editing && Boolean(mode.editOff)} {...(!mode.editing && editWhy ? { title: editWhy } : {})} onClick={() => !mode.editing && mode.onSelect(true)} data-mode="edit">
        <MousePointer2 size={14} aria-hidden="true" /> Edit
      </button>
    </div>
  );
}

/** Sources, then Share: the buttons of the panels beside the page. */
function Panels({ sources, share }: Pick<BarActions, "sources" | "share">) {
  const pill = (open: boolean) => cn(PILL, open && "bg-base-300");
  return (
    <>
      {sources ? (
        <button type="button" className={pill(sources.open)} aria-pressed={sources.open} onClick={sources.onPress} data-sources>
          <Database size={14} aria-hidden="true" /> Sources{sources.count > 0 ? ` · ${sources.count}` : ""}
        </button>
      ) : null}
      {share ? (
        <button type="button" className={pill(share.open)} aria-pressed={share.open} onClick={share.onPress} data-share>
          <Share2 size={14} aria-hidden="true" /> {share.label}
        </button>
      ) : null}
    </>
  );
}

/** The bar beside a chat: the page's name and where it is, and its buttons. */
export function BesideBar({ at, title, actions, from, onClose }: { at: ArtifactAt; title: string; actions: BarActions; from?: string; onClose: () => void }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-base-content/[0.08] bg-base-200 px-3 py-2" data-artifact-bar="beside">
      <div className="mr-auto min-w-0">
        <p className="truncate text-sm font-semibold text-base-content">{title}</p>
        <p className="truncate font-mono text-xs text-base-content/65">
          {at.agentId} · {at.path.replace(/\/index\.html$/, "")}
        </p>
      </div>
      {actions.mode ? <Modes mode={actions.mode} /> : null}
      <Widths phone={actions.phone} setPhone={actions.setPhone} />
      <Panels sources={actions.sources} share={actions.share} />
      <Link to="/artifacts/$agentId/$" params={{ agentId: at.agentId, _splat: at.path }} search={from ? { from } : {}} className={ROUND} aria-label="Full screen" title="Full screen" data-full-screen>
        <Maximize2 size={14} aria-hidden="true" />
      </Link>
      <button type="button" className={ROUND} onClick={onClose} aria-label="Close" title="Close" data-close>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * The page's chat, closed: the button that opens it floating again, with a dot where its agent waits for a yes there
 * or a turn of it ended since it was closed (`useUnseen`).
 */
export interface ClosedChat {
  who: string;
  unseen: "waits" | "ended" | null;
  onOpen: () => void;
}

function OpenChat({ who, unseen, onOpen }: ClosedChat) {
  return (
    <button type="button" className={cn(ROUND, "relative text-secondary")} onClick={onOpen} aria-label={`Open the chat with ${who}`} title="Open the chat" data-page-chat-button={unseen ?? ""}>
      <MessageCircle size={16} aria-hidden="true" />
      {unseen ? <span role="img" aria-label={unseen === "waits" ? "Waits for your yes" : "New reply"} className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-accent ring-2 ring-base-200" /> : null}
    </button>
  );
}

/** The bar full screen: back to the chat it came from, the page's name and when it changed, and its buttons. */
export function FullBar({ at, title, line, actions, from, chat }: { at: ArtifactAt; title: string; line: ReactNode; actions: BarActions; from?: string; chat?: ClosedChat }) {
  const wide = useWide();
  const back = from ? (
    <Link to="/chat/$sessionId" params={{ sessionId: from }} className={PILL} data-to-chat>
      <ArrowLeft size={14} aria-hidden="true" /> Chat
    </Link>
  ) : (
    <button type="button" className={PILL} onClick={() => window.history.back()} data-back>
      <ArrowLeft size={14} aria-hidden="true" /> Back
    </button>
  );
  return (
    <div className="shrink-0 border-b border-base-content/[0.08] bg-base-200" data-artifact-bar="full">
      <div className="flex items-center gap-2 px-3 py-2">
        {back}
        <div className="mr-auto min-w-0">
          <p className="truncate text-sm font-semibold text-base-content">{title}</p>
          <p className="truncate text-xs text-base-content/65" data-changed-line>
            {line}
          </p>
        </div>
        {wide ? (
          <div className="flex items-center gap-2">
            {actions.mode ? <Modes mode={actions.mode} /> : null}
            <Widths phone={actions.phone} setPhone={actions.setPhone} />
            <Panels sources={actions.sources} share={actions.share} />
            {from ? (
              <Link to="/chat/$sessionId" params={{ sessionId: from }} search={{ artifact: besideValue(at) }} className={ROUND} aria-label="Leave full screen" title="Leave full screen" data-leave-full>
                <Minimize2 size={14} aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        ) : null}
        {chat ? <OpenChat {...chat} /> : null}
      </div>
      {wide ? null : (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-2" data-bar-phone>
          {actions.mode ? <Modes mode={actions.mode} /> : null}
          <Panels sources={actions.sources} share={actions.share} />
        </div>
      )}
    </div>
  );
}
