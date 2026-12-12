/**
 * Choosing a folder of this machine for an agent: a browser over the folders Nouride's own user can see, a field for
 * a path pasted, and whether the agent may write there or only read. The add sheet and the New Agent form both use it.
 * Picking a row fills the path; the arrow beside it goes into that folder.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, CornerLeftUp, Folder } from "lucide-react";
import { api } from "@/commons/lib/api";
import { ErrorNote } from "@/commons/components/ui/ui";
import { cn } from "@/commons/lib/utils";

export type FolderAccess = "write" | "read";

const ACCESS: { value: FolderAccess; label: string }[] = [
  { value: "write", label: "Read and write" },
  { value: "read", label: "Read only" },
];

/** The parts of a path as breadcrumb steps, each with the path it goes to. */
function crumbs(path: string): { name: string; path: string }[] {
  const parts = path.split("/").filter(Boolean);
  return parts.map((name, index) => ({ name, path: `/${parts.slice(0, index + 1).join("/")}` }));
}

/** The folder list: where it is, the way up, and the folders in it. */
function FolderBrowser({ picked, onPick }: { picked: string; onPick: (path: string) => void }) {
  const [at, setAt] = useState("/");
  const listing = useQuery({ queryKey: ["folder-browse", at], queryFn: () => api.browseFolders(at), retry: false });
  const here = listing.data;
  const steps = crumbs(here?.path ?? at);

  return (
    <div className="space-y-2">
      <nav aria-label="Where you are" className="flex flex-wrap items-center gap-1 font-mono text-xs text-base-content/65">
        <button type="button" className="btn btn-ghost btn-xs rounded-lg font-mono" onClick={() => setAt("/")}>
          /
        </button>
        {steps.map((step) => (
          <span key={step.path} className="flex items-center gap-1">
            <ChevronRight size={12} aria-hidden="true" />
            <button type="button" className="btn btn-ghost btn-xs rounded-lg font-mono" onClick={() => setAt(step.path)}>
              {step.name}
            </button>
          </span>
        ))}
      </nav>
      <ErrorNote error={listing.error} />
      <ul aria-label="Folders" className="divide-base-content/10 border-base-content/10 max-h-56 divide-y overflow-y-auto rounded-xl border">
        {here?.parent != null ? (
          <li>
            <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-base-200/60" onClick={() => setAt(here.parent!)}>
              <CornerLeftUp size={15} className="shrink-0 opacity-50" aria-hidden="true" />
              Up one folder
            </button>
          </li>
        ) : null}
        {(here?.folders ?? []).map((folder) => (
          <li key={folder.path} className={cn("flex items-center", folder.path === picked && "bg-primary/10")}>
            <button type="button" aria-pressed={folder.path === picked} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left hover:bg-base-200/60" onClick={() => onPick(folder.path)}>
              <Folder size={15} className="shrink-0 opacity-50" aria-hidden="true" />
              <span className="truncate font-mono text-sm">{folder.name}</span>
            </button>
            <button type="button" className="btn btn-ghost btn-xs mr-1 rounded-lg" aria-label={`Open ${folder.name}`} onClick={() => setAt(folder.path)}>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {here?.said ? <p className="text-xs text-base-content/65">{here.said}</p> : null}
    </div>
  );
}

/** Read and write, or Read only: the one choice, Read and write first. */
function AccessChoice({ value, onChange }: { value: FolderAccess; onChange: (access: FolderAccess) => void }) {
  return (
    <div role="radiogroup" aria-label="Access" className="grid grid-cols-2 gap-2">
      {ACCESS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn("rounded-xl border px-3 py-2 text-sm transition-all", value === option.value ? "border-primary/40 bg-primary/10" : "border-base-content/[0.08] hover:bg-base-200/60")}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The path field every picker has: monospace, filled by a pick, typed or pasted over. */
function PathField({ value, onChange, label = "Or paste a path" }: { value: string; onChange: (path: string) => void; label?: string }) {
  return (
    <input type="text" aria-label={label} className="input input-sm w-full rounded-xl font-mono" placeholder="/home/you/projects/app" value={value} onChange={(event) => onChange(event.target.value)} />
  );
}

/** The whole picker: browser, path field and access. */
export function FolderPicker({ path, onPath, access, onAccess }: { path: string; onPath: (path: string) => void; access: FolderAccess; onAccess: (access: FolderAccess) => void }) {
  return (
    <div className="space-y-4">
      <FolderBrowser picked={path} onPick={onPath} />
      <div className="space-y-1.5">
        <span className="block text-xs font-semibold">Or paste a path</span>
        <PathField value={path} onChange={onPath} />
      </div>
      <div className="space-y-1.5">
        <span className="block text-xs font-semibold">Access</span>
        <AccessChoice value={access} onChange={onAccess} />
      </div>
    </div>
  );
}

/** The New Agent form's optional folder: a path to type, the browser behind a button, and the access once a path is there. */
export function ProjectFolderField({ path, onPath, access, onAccess }: { path: string; onPath: (path: string) => void; access: FolderAccess; onAccess: (access: FolderAccess) => void }) {
  const [browsing, setBrowsing] = useState(false);
  const label = "A project folder for it? (optional)";
  return (
    <div className="space-y-1.5">
      <span className="text-base-content/85 block font-mono text-xs font-semibold uppercase tracking-wider">{label}</span>
      <div className="space-y-3">
        <PathField value={path} onChange={onPath} label={label} />
        {browsing ? (
          <FolderBrowser picked={path} onPick={onPath} />
        ) : (
          <button type="button" className="btn btn-ghost btn-xs rounded-lg" onClick={() => setBrowsing(true)}>
            Browse folders
          </button>
        )}
        {path.trim() ? <AccessChoice value={access} onChange={onAccess} /> : null}
      </div>
    </div>
  );
}
