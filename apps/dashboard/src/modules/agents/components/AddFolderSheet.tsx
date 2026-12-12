/**
 * The sheet that adds a folder to an agent: a bottom sheet on a phone, under its button from a tablet up (`PopoverSheet`).
 * It asks the daemon to let the agent in and says the answer in the daemon's words; on success the list is read again.
 */

import { useState, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { api } from "@/commons/lib/api";
import { ErrorNote } from "@/commons/components/ui/ui";
import { PopoverSheet } from "@/commons/components/ui/PopoverSheet";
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
    <div className="min-h-0 space-y-4 overflow-y-auto p-4">
      <h2 className="font-display text-lg font-medium tracking-tight max-md:hidden">Add a folder</h2>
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

export function AddFolderSheet({ open, onClose, anchor, agentId, name }: { open: boolean; onClose: () => void; anchor: RefObject<HTMLElement | null>; agentId: string; name: string }) {
  return (
    <PopoverSheet open={open} onClose={onClose} anchor={anchor} label="Add a folder" width={440}>
      <AddBody agentId={agentId} name={name} />
    </PopoverSheet>
  );
}
