/**
 * The panel that adds a folder to an agent: a bottom sheet on a phone, the dashboard's own centred dialog from a
 * tablet up. It holds a folder list, a path field, Access and Add, which are too tall for a panel hung under its
 * button over a laptop's sidebar. It asks the daemon to let the agent in and says the answer in the daemon's words; on
 * success the list is read again.
 */

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck, X } from "lucide-react";
import { api } from "@/commons/lib/api";
import { ErrorNote } from "@/commons/components/ui/ui";
import { Leaving, overPage } from "@/commons/components/ui/OverPage";
import { Sheet } from "@/commons/components/ui/Sheet";
import { useWide } from "@/commons/hooks/use-wide";
import { useShownMutation } from "@/commons/hooks/use-shown-mutation";
import { FolderPicker, type FolderAccess } from "./FolderPicker";

function AddBody({ agentId, name }: { agentId: string; name: string }) {
  const queryClient = useQueryClient();
  const [path, setPath] = useState("");
  const [access, setAccess] = useState<FolderAccess>("write");
  const add = useShownMutation({
    mutationFn: () => api.addAgentFolder(agentId, path.trim(), access),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agent-folders", agentId] }),
  });

  return (
    <div className="space-y-4">
      {add.data ? (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-success/10 p-3 text-sm text-success">
          <CircleCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          {add.data.said}
        </p>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (path.trim() && !add.isPending) add.mutate();
          }}
        >
          <FolderPicker path={path} onPath={setPath} access={access} onAccess={setAccess} />
          <ErrorNote error={add.error} />
          {add.isPending ? <p className="text-sm text-base-content/65">Letting {name} in…</p> : null}
          <button type="submit" className="btn btn-primary btn-sm w-full rounded-xl" disabled={add.isPending || !path.trim()}>
            Add
          </button>
        </form>
      )}
    </div>
  );
}

/** The dialog's box is held to the window (`max-h-[90dvh]`), and its list scrolls in itself so Add stays in view. */
function AddDialog({ onClose, agentId, name }: { onClose: () => void; agentId: string; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;

  useEffect(() => {
    const opener = document.activeElement;
    box.current?.querySelector<HTMLElement>("input")?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closing.current();
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  return overPage(
    <div className="modal modal-open" role="dialog" aria-label="Add a folder">
      <div ref={box} className="modal-box flex max-h-[90dvh] max-w-lg flex-col gap-3 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-medium tracking-tight">Add a folder</h2>
          <button type="button" className="btn btn-ghost btn-sm rounded-xl" aria-label="Close Add a folder" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <AddBody agentId={agentId} name={name} />
      </div>
      <button type="button" className="modal-backdrop" aria-label="Close" onClick={onClose} />
    </div>,
  );
}

export function AddFolderSheet({ open, onClose, agentId, name }: { open: boolean; onClose: () => void; agentId: string; name: string }) {
  const wide = useWide();
  if (!wide) {
    return (
      <Sheet open={open} onClose={onClose} label="Add a folder" lazy>
        <div className="min-h-0 overflow-y-auto p-4">
          <AddBody agentId={agentId} name={name} />
        </div>
      </Sheet>
    );
  }
  return <Leaving value={open}>{() => <AddDialog onClose={onClose} agentId={agentId} name={name} />}</Leaving>;
}
