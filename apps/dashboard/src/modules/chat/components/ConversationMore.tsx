/**
 * A conversation's More, the last button of its bar. From a tablet's width a menu under it: its work notes and its
 * deletion, the bar holding the rest, and History and a new chat too where the bar has no room for them (`packed`: the
 * chat beside what is open). On a phone the phone's one sheet (`Sheet`), "This conversation", holding all that
 * is done to the conversation as a whole: its model and effort, its CLI's use, History, a new chat, its work notes,
 * and its deletion. Seven buttons and a cat in a phone's bar left the agent's name no room and pushed More past the
 * screen's edge; the bar keeps the way back, the agent, its artifacts and this.
 *
 * The sheet stays drawn while closed, so a row's own panel (the model's, the use's) lives on after the sheet goes:
 * a row closes the sheet and opens its panel in its place.
 */

import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Ellipsis, History, NotebookPen, Plus, Trash2 } from "lucide-react";
import { ChatChoice, type FirstChoice } from "@/commons/components/chat/ChatChoice";
import { LimitRing } from "@/commons/components/chat/LimitRing";
import { useConfirm } from "@/commons/components/ui/confirm";
import { DropdownMenu } from "@/commons/components/ui/DropdownMenu";
import { Sheet } from "@/commons/components/ui/Sheet";
import { RowBody, SHEET_ROW, SheetRow } from "@/commons/components/ui/SheetRow";
import { useWide } from "@/commons/hooks/use-wide";
import { cn } from "@/commons/lib/utils";
import { DELETE_CONVERSATION } from "../lib/history";

export interface MoreProps {
  agentId: string;
  name: string;
  sessionId: string | undefined;
  /** It answers no more here: a deleted agent, or a chat that lives on a chat app. */
  readOnly: boolean;
  gone: boolean | undefined;
  history: { open: boolean; toggle: () => void };
  /** A wide window's bar too narrow for History and a new chat: they are rows of the menu. */
  packed?: boolean;
  notes?: { open: boolean; count: number; toggle: () => void };
  choice?: { first: FirstChoice; onFirst: (next: FirstChoice) => void };
  onDelete: () => void;
  deleting: boolean;
  /** The bar's button look. */
  buttonClassName: string;
}

const notesWords = (notes: NonNullable<MoreProps["notes"]>) => (notes.open ? "Hide work notes" : "Work notes");
const notesCount = (count: number) => (count > 0 ? `${count} ${count === 1 ? "task" : "tasks"}` : undefined);

export function ConversationMore(props: MoreProps) {
  const wide = useWide();
  const { ask, dialog } = useConfirm();
  const remove = async () => {
    if (await ask(DELETE_CONVERSATION)) props.onDelete();
  };
  return (
    <>
      {wide ? <MoreMenu {...props} onRemove={remove} /> : <MoreSheet {...props} onRemove={remove} />}
      {dialog}
    </>
  );
}

function MoreMenu({ agentId, name, gone, history, packed, notes, sessionId, deleting, buttonClassName, onRemove }: MoreProps & { onRemove: () => void }) {
  if (!notes && !sessionId && !packed) return null;
  return (
    <DropdownMenu
      trigger={<Ellipsis size={17} aria-hidden="true" />}
      triggerClassName={cn(buttonClassName, "w-11 px-0 sm:w-9")}
      ariaLabel="More for this conversation"
      width={240}
      menuClassName="rounded-2xl border border-base-content/[0.08] bg-base-100 p-1.5 shadow-soft"
    >
      {(close) => (
        <>
          {packed ? (
            <li>
              <button type="button" className="min-h-11 gap-3 rounded-xl text-sm" aria-expanded={history.open} aria-label={`${name}'s conversations`} onClick={() => { close(); history.toggle(); }}>
                <History size={16} aria-hidden="true" /> History
              </button>
            </li>
          ) : null}
          {packed && !gone ? (
            <li>
              <Link to="/chat" search={{ agent: agentId }} className="min-h-11 gap-3 rounded-xl text-sm" onClick={close} aria-label={`New chat with ${name}`}>
                <Plus size={16} aria-hidden="true" /> New chat
              </Link>
            </li>
          ) : null}
          {notes ? (
            <li>
              <button type="button" className="min-h-11 gap-3 rounded-xl text-sm" onClick={() => { close(); notes.toggle(); }}>
                <NotebookPen size={16} aria-hidden="true" />
                {notes.open ? notesWords(notes) : [notesWords(notes), notesCount(notes.count)].filter(Boolean).join(" · ")}
              </button>
            </li>
          ) : null}
          {sessionId ? (
            <li>
              <button type="button" className="min-h-11 gap-3 rounded-xl text-sm text-error" disabled={deleting} onClick={() => { close(); onRemove(); }}>
                <Trash2 size={16} aria-hidden="true" /> Delete conversation
              </button>
            </li>
          ) : null}
        </>
      )}
    </DropdownMenu>
  );
}

function MoreSheet({ agentId, name, sessionId, readOnly, gone, history, notes, choice, deleting, buttonClassName, onRemove }: MoreProps & { onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  /** A row that does its thing once the sheet has gone. */
  const then = (act: () => void) => () => { close(); act(); };
  return (
    <>
      <button type="button" className={cn(buttonClassName, "w-11 px-0", open && "bg-secondary/10 text-secondary")} aria-label="More for this conversation" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} data-conversation-more="">
        <Ellipsis size={17} aria-hidden="true" />
      </button>
      <Sheet open={open} onClose={close} label="This conversation">
        <div className="flex flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-1 pb-4" data-conversation-more-rows="">
          {choice && !readOnly && !gone ? <ChatChoice agentId={agentId} name={name} sessionId={sessionId} first={choice.first} onFirst={choice.onFirst} buttonClassName="" row={close} /> : null}
          {!gone ? <LimitRing agentId={agentId} name={name} buttonClassName="" row={close} /> : null}
          <hr className="mx-2.5 my-1.5 border-base-content/[0.08]" />
          <SheetRow icon={<History size={17} />} title="History" detail={`${name}'s conversations`} aria-expanded={history.open} onClick={then(history.toggle)} />
          {gone ? null : (
            <Link to="/chat" search={{ agent: agentId }} className={SHEET_ROW} onClick={close} aria-label={`New chat with ${name}`}>
              <RowBody icon={<Plus size={17} />} title="New chat" />
            </Link>
          )}
          {notes ? <SheetRow icon={<NotebookPen size={17} />} title={notesWords(notes)} detail={notes.open ? undefined : notesCount(notes.count)} onClick={then(notes.toggle)} /> : null}
          {sessionId ? (
            <>
              <hr className="mx-2.5 my-1.5 border-base-content/[0.08]" />
              <SheetRow icon={<Trash2 size={17} />} title="Delete this conversation" className="text-error" disabled={deleting} onClick={then(onRemove)} />
            </>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
