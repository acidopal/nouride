/**
 * An artifact's page: ids for its text elements, and its words saved. The page itself is framed from the preview's
 * address (`artifactFrame`), never fetched: it answers only a frame.
 */

import { control, request } from "./api.client";
import type { ActiveArtifact, ArtifactAbout, ArtifactChecked, ArtifactEditView, ArtifactIds, ArtifactSaved, ArtifactSourceRows, ArtifactSources } from "@nouride/wire";

/** An element's words by slot, before and after a person's edit. */
export interface ArtifactEdit {
  id: string;
  before: string[];
  after: string[];
}

export const artifactsApi = {
  /**
   * The page for editing as the person left it in Preview: `shown` is the page's markup Preview was showing, where it could
   * say it; without it the file's own is loaded.
   */
  artifactEditView: (input: { agent: string; path: string; channel: string; shown?: string }) => request<ArtifactEditView>(`${control}/artifacts/edit-view`, { method: "POST", body: JSON.stringify(input) }),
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
  artifactEdit: (input: { agent: string; path: string; edits: ArtifactEdit[] }) => request<ArtifactSaved>(`${control}/artifacts/edit`, { method: "POST", body: JSON.stringify(input) }),
};

/** The picture on a page's card, by the hash `artifactAbout` gave: a new picture is a new address, never an old one cached. */
export function artifactPicture(agent: string, path: string, picture: string): string {
  return `${control}/artifacts/picture?${new URLSearchParams({ agent, path, v: picture })}`;
}

/** The frame's address in Preview: the page as it is, with the channel its messages carry. Edit's is what `artifactEditView` answers. */
export function artifactFrame(agent: string, path: string, channel: string): string {
  return `${control}/preview/artifact?${new URLSearchParams({ agent, path, channel })}`;
}
