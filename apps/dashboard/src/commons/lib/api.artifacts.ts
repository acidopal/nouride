/**
 * An artifact's page: ids for its text elements, and its words saved. The page itself is never fetched: it is framed
 * from an address the daemon gives (`artifactView`, `artifactEditView`), which answers only a frame.
 */

import { control, request } from "./api.client";
import type { ActiveArtifact, ArtifactAbout, ArtifactChecked, ArtifactFrame, ArtifactIds, ArtifactSaved, ArtifactShared, ArtifactShares, ArtifactSourceRows, ArtifactSources, ArtifactText, ArtifactTextSaved } from "@nouride/wire";

/** An element's words by slot, before and after a person's edit. */
export interface ArtifactEdit {
  id: string;
  before: string[];
  after: string[];
}

export const artifactsApi = {
  /**
   * The address Preview's frame loads: the page as it is, running, with the channel its messages carry. For a page that
   * is not HTML, the address of the file itself (its picture, its player, its reader), which carries none.
   */
  artifactView: (input: { agent: string; path: string; channel?: string }) => request<ArtifactFrame>(`${control}/artifacts/view`, { method: "POST", body: JSON.stringify(input) }),
  /** A markdown page's or a table's own text, and the hash a save of it names. */
  artifactText: (agent: string, path: string) => request<ArtifactText>(`${control}/artifacts/text?${new URLSearchParams({ agent, path })}`),
  /** A markdown page's text saved over the bytes that were read (`sha256`): refused where the agent wrote it meanwhile. */
  saveArtifactText: (input: { agent: string; path: string; text: string; sha256: string }) => request<ArtifactTextSaved>(`${control}/artifacts/text`, { method: "POST", body: JSON.stringify(input) }),
  /**
   * The page for editing as the person left it in Preview: `shown` is the page's markup Preview was showing, where it could
   * say it; without it the file's own is loaded.
   */
  artifactEditView: (input: { agent: string; path: string; channel: string; shown?: string }) => request<ArtifactFrame>(`${control}/artifacts/edit-view`, { method: "POST", body: JSON.stringify(input) }),
  artifactIds: (input: { agent: string; path: string }) => request<ArtifactIds>(`${control}/artifacts/ids`, { method: "POST", body: JSON.stringify(input) }),
  activeArtifact: (sessionId: string) => request<ActiveArtifact>(`${control}/sessions/${encodeURIComponent(sessionId)}/artifact`),
  /** `agent`: whose page it is, where the caller knows (a card's Open): refused where it is not the conversation's agent's. */
  pointArtifact: (sessionId: string, path: string | null, agent?: string) =>
    request<ActiveArtifact>(`${control}/sessions/${encodeURIComponent(sessionId)}/artifact`, { method: "PUT", body: JSON.stringify({ path, ...(agent ? { agent } : {}) }) }),
  artifactCheck: (agent: string, path: string) => request<ArtifactChecked>(`${control}/artifacts/check?${new URLSearchParams({ agent, path })}`),
  /** Its title and a hash of its bytes: the chat's card names it, and an open page loads again when it changes. */
  artifactAbout: (agent: string, path: string) => request<ArtifactAbout>(`${control}/artifacts/about?${new URLSearchParams({ agent, path })}`),
  /** What `sources.json` beside the page says, its problems in words. A 404 is a page that names no sources. */
  artifactSources: (agent: string, path: string) => request<ArtifactSources>(`${control}/artifacts/sources?${new URLSearchParams({ agent, path })}`),
  /** The first rows of one data file the page lists, and the file's own count of rows: never the file whole. */
  artifactSourceRows: (agent: string, path: string, file: string) => request<ArtifactSourceRows>(`${control}/artifacts/sources/rows?${new URLSearchParams({ agent, path, file })}`),
  /** What a guest link of this page would carry, how long one may last, and the page's live links. */
  artifactShares: (agent: string, path: string) => request<ArtifactShares>(`${control}/artifacts/shares?${new URLSearchParams({ agent, path })}`),
  /** The press is the person's yes: a link is made at once. A refusal comes back with its own words in `plain`. */
  shareArtifact: (input: { agent: string; path: string; days: number; password?: string }) => request<ArtifactShared>(`${control}/artifacts/shares`, { method: "POST", body: JSON.stringify(input) }),
  revokeArtifactShare: (id: string) => request<ArtifactShared>(`${control}/artifacts/shares/revoke`, { method: "POST", body: JSON.stringify({ id }) }),
  artifactEdit: (input: { agent: string; path: string; edits: ArtifactEdit[] }) => request<ArtifactSaved>(`${control}/artifacts/edit`, { method: "POST", body: JSON.stringify(input) }),
};

/** The picture on a page's card, by the hash `artifactAbout` gave: a new picture is a new address, never an old one cached. */
export function artifactPicture(agent: string, path: string, picture: string): string {
  return `${control}/artifacts/picture?${new URLSearchParams({ agent, path, v: picture })}`;
}
