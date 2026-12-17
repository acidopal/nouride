/**
 * The strip under an artifact's bar while it is in Edit: what to do with the page, what the script says of a figure, and
 * the words changed by hand with Save and Discard. Save and Discard are drawn only once something changed. Where the
 * agent changed the page under words not saved (`behind`), it says so: the words are the person's to keep or drop.
 * A page opened with no conversation (`asking` false) has no Ask, and the line says where one is.
 */

import type { ArtifactEdit } from "@/commons/lib/api.artifacts";

export function EditBar({ who, asking, editable, computed, note, behind, changes, saving, onSave, onDiscard }: { who: string; asking: boolean; editable: number | null; computed: string | null; note: string | null; behind: boolean; changes: ArtifactEdit[]; saving: boolean; onSave: () => void; onDiscard: () => void }) {
  return (
    <div className="shrink-0 space-y-2 bg-base-200/50 px-3 py-2 text-sm" data-edit-bar>
      <p className="text-base-content/75" data-edit-ready={editable ?? undefined}>
        {editLine(who, asking, editable)}
      </p>
      {computed ? (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-2 py-1 text-base-content" data-computed-note>
          This figure comes from <code className="font-mono">{computed}</code>. Changing it here changes the words on the page, not the data. To change the data, ask {who} to run the script again.
        </p>
      ) : null}
      {note ? <p className="text-base-content/75">{note}</p> : null}
      {behind ? (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-2 py-1 text-base-content" data-page-changed>
          {who} changed this page: Save or Discard to see it.
        </p>
      ) : null}
      {changes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base-content/75" data-changes={changes.length}>
            {changes.length === 1 ? "1 change" : `${changes.length} changes`}
          </span>
          <button type="button" className="btn btn-primary btn-sm min-h-11 rounded-full sm:min-h-8" disabled={saving} onClick={onSave} data-save>
            Save
          </button>
          <button type="button" className="btn btn-ghost btn-sm min-h-11 rounded-full sm:min-h-8" disabled={saving} onClick={onDiscard} data-discard>
            Discard
          </button>
        </div>
      ) : null}
    </div>
  );
}

function editLine(who: string, asking: boolean, editable: number | null): string {
  if (editable === null) return "Opening it for editing…";
  const words = "Edit words changes its text yourself. Only words change that way: never a picture, a link or the layout.";
  if (asking) return `Pick an element: Ask collects it for ${who}${editable === 0 ? "." : `, ${words}`}`;
  const elsewhere = `To ask ${who} about an element, open this page from its chat.`;
  return editable === 0 ? `Nothing here has words to change by hand. ${elsewhere}` : `Pick an element: ${words} ${elsewhere}`;
}
