/**
 * What the pane has open, as the Chats page's address says it: `?pane=<kind>:<id>`. The kind is one the page gives the
 * pane (`Pane`); the id is that kind's own, taken whole after the first colon, so an id may hold colons and slashes of
 * its own. An address that names no kind and id names nothing.
 */

export interface PaneOpen {
  kind: string;
  id: string;
}

/** A kind's name: lower-case letters, as an address writes it. */
const KIND = /^[a-z]+$/;

export const paneValue = (open: PaneOpen): string => `${open.kind}:${open.id}`;

export function paneOf(value: string | undefined): PaneOpen | null {
  const at = value?.indexOf(":") ?? -1;
  if (!value || at < 1 || at === value.length - 1) return null;
  const kind = value.slice(0, at);
  return KIND.test(kind) ? { kind, id: value.slice(at + 1) } : null;
}
