/**
 * The artifact's folder in its agent's Workspace, where its pages, data and pictures are (`ArtifactBar`). The
 * Workspace's address names a folder by its whole path in the workspace, which the daemon says (`systemWorkspace`):
 * a path in the agent's own folder alone opened the agent's folder at its top. An admin's, as the Workspace is, and
 * not drawn until the daemon has said where the workspace is.
 */

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FolderOpen } from "lucide-react";
import { api } from "@/commons/lib/api";
import { agentFolder } from "@/commons/lib/files/workspace";
import type { ArtifactAt } from "./beside";

/** `children`: words after its icon, as a line of the phone bar's More. */
export function ArtifactFolder({ at, className, children, role }: { at: ArtifactAt; className: string; children?: ReactNode; role?: "menuitem" }) {
  const where = useQuery({ queryKey: ["system", "workspace"], queryFn: api.systemWorkspace, staleTime: 5 * 60_000, retry: false });
  if (!where.data?.path) return null;
  const folder = at.path.split("/").slice(0, -1).join("/");
  const words = `Open its folder: ${folder}`;
  return (
    <Link to="/agents/$agentId/workspace" params={{ agentId: at.agentId }} search={{ path: `${agentFolder(where.data.path, at.agentId)}/${folder}` }} className={className} aria-label={words} title={words} role={role} data-artifact-folder>
      <FolderOpen size={14} aria-hidden="true" />
      {children}
    </Link>
  );
}
