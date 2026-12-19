/**
 * Where an artifact opens from a chat: in the pane beside the conversation on the Chats page from a laptop's width up
 * (`OpenPaneContext`, as the pane's `artifact` kind); anywhere else, and on a phone, full screen on the page's own
 * address, with the conversation it came from (`from`), so its bar leads back there and its field asks the same agent.
 */

export interface ArtifactAt {
  agentId: string;
  /** In the agent's folder: `artifacts/pempek/index.html`. */
  path: string;
}

/** The pane's kind for an artifact's page. */
export const ARTIFACT_KIND = "artifact";

/** A step's `page` as the artifact it names: `/artifacts/<agent>/<path>`, or null for any other page. */
export function artifactOfPage(page: string): ArtifactAt | null {
  const match = /^\/artifacts\/([^/]+)\/(.+)$/.exec(page);
  return match ? { agentId: decodeURIComponent(match[1]!), path: match[2]!.split("/").map(decodeURIComponent).join("/") } : null;
}

/** A page's id as the pane's `artifact` kind: its agent, then its path in the agent's folder; and back. */
export const artifactId = (at: ArtifactAt) => `${at.agentId}/${at.path}`;
export function artifactOfId(id: string): ArtifactAt | null {
  const at = id.indexOf("/");
  return at > 0 && at < id.length - 1 ? { agentId: id.slice(0, at), path: id.slice(at + 1) } : null;
}

/** A page's name where it has no title of its own: its folder for a folder's index, of whatever kind, or its file. */
export function folderName(path: string): string {
  const parts = path.split("/");
  return /^index\.[^.]+$/.test(parts.at(-1)!) && parts.length > 1 ? parts.at(-2)! : parts.at(-1)!;
}
