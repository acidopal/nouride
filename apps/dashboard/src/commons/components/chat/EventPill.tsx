/**
 * Something that happened *to* the conversation, drawn the way a chat app draws it: centred, small,
 * and clearly not anybody's message.
 *
 * WhatsApp's version of this — "Sam added Nero", "you changed the group name" — is the reference,
 * and the shape is the point. Most of what changes about a room is not something anybody typed, and
 * rendering it as a message is a lie about who said it. The dashboard already had one of these for a
 * background job waking the agent (`SystemNote` in `Turn.tsx`); this is the general case.
 *
 * The `kind` comes from the daemon rather than being guessed from the sentence, which is the one real
 * improvement over `SystemNote`: that one matches the daemon's exact wording with regexes, and its
 * own comment records why — a loose `/failed/` labelled a green test run as a failure, because the
 * text contained `0 failed`. A heading that lies about an outcome is worse than a generic one.
 */

import {
  CircleSlash,
  Hash,
  KeyRound,
  LogIn,
  Forward,
  LogOut,
  MessageSquareOff,
  MoveRight,
  RotateCw,
  StickyNote,
  Users,
} from "lucide-react";
import type { ChatEvent } from "@nouride/wire";
import { Markdown } from "@/commons/components/ui/Markdown";
import { Linked } from "@/commons/components/ui/markdown/inline";

const ICONS: Record<ChatEvent["kind"], typeof Hash> = {
  joined: LogIn,
  left: LogOut,
  topic: Hash,
  moved: MoveRight,
  dropped: MessageSquareOff,
  ambiguous: Users,
  hop_budget: CircleSlash,
  delegated: Forward,
  restart: RotateCw,
  secret: KeyRound,
  note: StickyNote,
};

/** Past this, or with a line break, an event is a card, not a pill. */
const PILL_CHARS = 160;

/**
 * `words`: what to say, where the page says it in its own words (`eventWords`) rather than the daemon's sentence.
 * `motion`: how it arrives (`useMotionList`).
 */
export function EventPill({ event, words, motion = "" }: { event: ChatEvent; words?: string; motion?: string }) {
  const Icon = ICONS[event.kind] ?? StickyNote;
  const text = words ?? event.text;

  // A line or two stays a pill. Anything longer — a mission's notice with its report — is a card with its lines and its
  // markdown kept: in a pill, a paragraph ran out past the rounded ends, its line breaks gone and its backticks shown.
  if (text.includes("\n") || text.length > PILL_CHARS) {
    return (
      <div className={`flex justify-center w-full ${motion}`}>
        <div
          className="flex w-full max-w-2xl items-start gap-2 rounded-2xl border border-base-content/[0.08] bg-base-200/60 px-4 py-3 text-base-content/75"
          data-event-kind={event.kind}
          data-shape="card"
        >
          <Icon size={13} className="mt-0.5 shrink-0 opacity-70" />
          {/* A branch name or a path is one long word: broken anywhere rather than run out of the card. */}
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <Markdown source={text} compact />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex justify-center w-full ${motion}`}>
      {/* Corners a step short of round: a pill of two lines read as a dented capsule. Never wider than the chat: an
          address in it ran 90px past a phone's screen and the whole conversation scrolled sideways. */}
      <div
        className="inline-flex min-w-0 max-w-full sm:max-w-xl items-start gap-2 rounded-2xl border border-base-content/[0.08] bg-base-200/60 px-3 py-1.5 text-xs leading-normal text-base-content/65"
        // The kind is on the element rather than only in the icon, so the reason a pill looks the way
        // it does is inspectable without cross-referencing this file.
        data-event-kind={event.kind}
      >
        <Icon size={13} className="mt-0.5 shrink-0 opacity-70" />
        {/* No mark that the agents were told it too: a small "AGENTS" beside the line read as internals to the person
            reading, and whether an agent knew is the agent's own transcript's question. */}
        <PillWords text={text} />
      </div>
    </div>
  );
}

/**
 * A pill's words. An address in them is a link that says Open, and the address itself a line under the words, cut at
 * the pill's edge: read whole, it was most of the pill, and it broke mid-word over two lines.
 */
function PillWords({ text }: { text: string }) {
  const found = /https?:\/\/\S+/.exec(text);
  if (!found) return <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>;
  const address = found[0];
  const before = text.slice(0, found.index).replace(/[\s:]+$/, "");
  const after = text.slice(found.index + address.length).trim();
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {before ? `${before} · ` : null}
      <Linked href={address}>Open</Linked>
      {after ? ` ${after}` : null}
      <span className="block truncate font-mono text-base-content/65" title={address} data-address="">
        {address.replace(/^https?:\/\//i, "")}
      </span>
    </span>
  );
}
