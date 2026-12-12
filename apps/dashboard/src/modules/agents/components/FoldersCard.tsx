/**
 * The folders an agent works in beside its own, on its Workspace tab. Each row says whether the agent reaches it, and
 * the daemon's own sentence where it does not, with the one way on (Fix lets the agent in again, Check looks again after
 * a switch in macOS). An admin adds and removes folders; anyone who sees the agent sees the list.
 */

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Folder, Plus } from "lucide-react";
import { api } from "@/commons/lib/api";
import type { AgentFolder } from "@nouride/wire";
import { Card, ErrorNote } from "@/commons/components/ui/ui";
import { useSaved } from "@/commons/hooks/use-saved";
import { AddFolderSheet } from "./AddFolderSheet";

const KIND_LINES = {
  shared: "Every agent here runs as Nouride's own user: a folder is ready when that user can open it.",
  container: "Nouride runs in a container here: a folder of this machine is added once it is mounted.",
} as const;

export function FoldersCard({ agentId, name }: { agentId: string; name?: string }) {
  const who = name || agentId;
  const queryClient = useQueryClient();
  const folders = useQuery({ queryKey: ["agent-folders", agentId], queryFn: () => api.agentFolders(agentId), retry: false });
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const saved = useSaved();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["agent-folders", agentId] });

  const fix = useMutation({
    mutationFn: (folder: AgentFolder) => api.addAgentFolder(agentId, folder.path, folder.access),
    onSuccess: async (answer) => {
      saved(answer, answer.said);
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (folder: AgentFolder) => api.removeAgentFolder(agentId, folder.path),
    onSuccess: async (answer) => {
      saved(answer, answer.said);
      await refresh();
    },
  });

  const editable = folders.data?.editable === true;
  const list = folders.data?.folders ?? [];
  const kind = folders.data?.kind;

  return (
    <Card title="Folders" description={`Folders ${who} works in, beside its own.`}>
      <div className="space-y-4">
        <ErrorNote error={folders.error ?? fix.error ?? remove.error} />
        {kind === "shared" || kind === "container" ? <p className="text-xs text-base-content/65">{KIND_LINES[kind]}</p> : null}
        {folders.isPending ? null : list.length === 0 ? (
          <p className="text-sm text-base-content/65">{who} works in its own folder alone.</p>
        ) : (
          <ul className="divide-base-content/10 divide-y" aria-label="Folders">
            {list.map((folder) => (
              <li key={folder.path} className="flex flex-wrap items-start gap-3 py-3">
                <Folder size={16} className="mt-0.5 shrink-0 opacity-50" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <span className="block font-mono text-sm [overflow-wrap:anywhere]">{folder.path}</span>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="badge badge-ghost badge-sm font-mono">{folder.access === "write" ? "Read and write" : "Read only"}</span>
                    {folder.state === "ready" ? (
                      <span className="flex items-center gap-1 text-success">
                        <Check size={13} aria-hidden="true" /> Ready
                      </span>
                    ) : (
                      <span className="text-base-content/70">{folder.said}</span>
                    )}
                  </div>
                </div>
                {editable || folder.fix === "check" ? (
                  <div className="flex shrink-0 items-center gap-1">
                    {folder.fix === "grant" && editable ? (
                      <button type="button" className="btn btn-outline btn-xs rounded-full" disabled={fix.isPending} onClick={() => fix.mutate(folder)} aria-label={`Fix ${folder.path}`}>
                        Fix
                      </button>
                    ) : null}
                    {folder.fix === "check" ? (
                      <button type="button" className="btn btn-outline btn-xs rounded-full" onClick={() => void refresh()} aria-label={`Check ${folder.path}`}>
                        Check
                      </button>
                    ) : null}
                    {editable ? (
                      <button type="button" className="btn btn-ghost btn-xs rounded-lg text-error hover:bg-error/10" disabled={remove.isPending} onClick={() => remove.mutate(folder)} aria-label={`Remove ${folder.path}`}>
                        Remove
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {editable ? (
          <>
            <button ref={addButton} type="button" className="btn btn-primary btn-sm gap-1.5 rounded-xl" onClick={() => setAdding(true)}>
              <Plus size={14} aria-hidden="true" /> Add a folder
            </button>
            <AddFolderSheet open={adding} onClose={() => setAdding(false)} anchor={addButton} agentId={agentId} name={who} />
          </>
        ) : null}
      </div>
    </Card>
  );
}
