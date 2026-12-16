/**
 * The elements picked on an artifact's page, over the chat's box: each a numbered row (the number is its pin's on the
 * page) with its kind and first words and a note of its own, and a way to take it out. The box's own text is the general
 * note. They scroll inside their own height, so the box and its Send stay in view on a phone: a share of the window,
 * and never more than the chat beside an artifact's page, half a phone's window, leaves over its head and the box.
 *
 * Tab goes from one note to the next and from the last one to the message box (`onPast`): each row's way out is
 * pressed, never stopped on, where it stood between two notes and took a Tab of its own for every row written.
 */

import { X } from "lucide-react";
import type { ChatAsks } from "@/commons/lib/chat-draft";

export function AskRows({ asks, who, onPast }: { asks: ChatAsks; who: string | undefined; onPast: () => void }) {
  const count = asks.rows.length;
  return (
    <section aria-label="Elements to change" className="flex max-h-[min(38dvh,calc(50dvh-10rem))] min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain rounded-2xl border border-base-content/[0.08] bg-base-200/60 p-2" data-ask-rows={count}>
      <div className="flex items-center justify-between gap-2 px-1 text-xs font-semibold text-base-content/70">
        <span>{`${count === 1 ? "1 element" : `${count} elements`}${who ? ` for ${who}` : ""}`}</span>
        <button type="button" className="btn btn-ghost btn-xs min-h-11 sm:min-h-6" onClick={asks.clear} data-ask-clear>
          Remove all
        </button>
      </div>
      <ol className="flex flex-col gap-2">
        {asks.rows.map((row, index) => (
          <li key={`${row.channel}:${row.ref}`} className="rounded-xl bg-primary/10 p-2" data-ask-row={index + 1}>
            <div className="flex items-center gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-content" aria-hidden="true">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-primary">
                {row.label || row.tag}
                {row.words && row.words !== row.label ? ` · ${row.words}` : ""}
                {row.within ? <span className="font-normal text-base-content/60">{` · in ${row.within}`}</span> : null}
              </span>
              <button type="button" tabIndex={-1} className="btn btn-ghost btn-sm btn-square min-h-11 min-w-11 shrink-0 sm:min-h-8 sm:min-w-8" aria-label={`Remove element ${index + 1}`} onClick={() => asks.remove(row)} data-ask-remove>
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <input
              className="input input-sm mt-1.5 h-11 w-full min-w-0 text-base sm:h-8 sm:text-sm"
              placeholder="What should change here?"
              aria-label={`Note for element ${index + 1}`}
              value={row.note}
              onChange={(event) => asks.setNote(row, event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Tab" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || index !== count - 1) return;
                event.preventDefault();
                onPast();
              }}
              data-ask-note
            />
          </li>
        ))}
      </ol>
    </section>
  );
}
