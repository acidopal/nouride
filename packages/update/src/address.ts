/**
 * An address as a message may show it: without its query.
 *
 * A licensed build is downloaded from a short-lived storage address, and its query is what opens it. These messages
 * reach the journal, the dashboard, a chat and the fleet's reports, so an address that still opens never goes with
 * them. Nor do the query's own words: `X-Amz-SignedHeaders` in a transfer that stalled read as a signature that did
 * not verify, and a release nobody had looked inside was reported as a bad one.
 */
export function shownAddress(url: string): string {
  const end = url.search(/[?#]/);
  return end < 0 ? url : url.slice(0, end);
}
