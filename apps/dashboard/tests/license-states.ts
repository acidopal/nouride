/**
 * The License page's answers, a state of a Nouride at a time: what a Community with no license is answered is the
 * route's own (`fixtures/wire.json`), and each of the others is that with what differs in it.
 */

import type { LicenseHeld, LicenseStatus } from "@nouride/wire";
import { WIRE } from "./mount-harness.ts";

const NOW = Date.parse("2026-12-23T10:00:00Z");
export const COMMUNITY = WIRE["/license"] as LicenseStatus;

const held = (over: Partial<LicenseHeld> = {}): LicenseHeld => ({
  kind: "server",
  id: "NRD-SERV-TEST-0002",
  state: "active",
  owner: { name: "Ana Wijaya", email: "ana@example.com" },
  ended: null,
  checkedAt: NOW - 5 * 60_000,
  libraryUrl: "https://app.nouverse.tech/vault/library",
  automaticUpdates: true,
  ...over,
});
const community = (over: Partial<LicenseStatus> = {}): LicenseStatus => ({ ...COMMUNITY, ...over });
/** A Pro asks for what is on sale only where it could take a license. */
const pro = (license: LicenseHeld | null, over: Partial<LicenseStatus> = {}): LicenseStatus => ({ ...COMMUNITY, edition: "pro", build: null, product: null, targets: [], license, ...over });
const ON_SALE = { product: COMMUNITY.product, build: COMMUNITY.build, targets: COMMUNITY.targets };
/** On Community the updates are Community's own. */
const waitingLicense = held({ automaticUpdates: null });
const connect = { userCode: "Y0FT-J72N", url: "https://app.nouverse.tech/connect", expiresAt: NOW + 9 * 60_000 };
const ended = (reason: NonNullable<LicenseHeld["ended"]>["reason"], at: string | null = "2026-12-20T08:00:00.000Z") => held({ state: "ended", ended: { reason, at } });

export const STATES = {
  community: community(),
  notOnSale: community({ product: null }),
  noBuild: community({ build: "none", targets: ["linux-x64", "linux-arm64-musl", "darwin-arm64"] }),
  olderPro: community({ build: "older" }),
  updateFirst: community({ build: "update_first" }),
  container: community({ install: "container" }),
  homeApp: community({ install: "home_app" }),
  byHand: community({ install: "by_hand" }),
  unreachable: community({ product: null, build: null, targets: [], unreachable: true }),
  connecting: community({ connect: { ...connect, state: "waiting" } }),
  turnedDown: community({ connect: { ...connect, state: "denied" } }),
  ranOut: community({ connect: { ...connect, state: "expired" } }),
  downloading: community({ license: waitingLicense, product: null, change: { step: "downloading", percent: 42 } }),
  installing: community({ license: waitingLicense, product: null, change: { step: "installing", percent: null } }),
  restarting: community({ license: waitingLicense, product: null, change: { step: "restarting", percent: null } }),
  didNotStart: community({ license: waitingLicense, product: null, change: { step: "failed", percent: null, failed: { what: "start", detail: "the Pro build did not come up on this machine" } } }),
  heldOnCommunity: community({ license: waitingLicense, product: null }),
  heldAndOlder: community({ license: waitingLicense, product: null, build: "older" }),
  heldAndUnreachable: community({ license: waitingLicense, product: null, unreachable: true }),
  didNotStartAndUnreachable: community({ license: waitingLicense, product: null, unreachable: true, change: { step: "failed", percent: null, failed: { what: "start", detail: "the Pro build did not come up on this machine" } } }),
  refundedOnCommunity: community({ license: { ...ended("refunded"), automaticUpdates: null } }),
  movedOnCommunity: community({ license: { ...ended("moved", null), automaticUpdates: null } }),
  movedAndOlder: community({ license: { ...ended("moved", null), automaticUpdates: null }, build: "older" }),
  movedAndContainer: community({ license: { ...ended("moved", null), automaticUpdates: null }, install: "container" }),
  unlicensedPro: pro(null, ON_SALE),
  unlicensedAndNotOnSale: pro(null, { ...ON_SALE, product: null }),
  unlicensedAndUnreachable: pro(null, { unreachable: true }),
  licensed: pro(held()),
  pending: pro(held({ state: "pending", owner: null, checkedAt: null })),
  suspended: pro(held({ state: "suspended" })),
  otherHardware: pro(held({ state: "mismatch" }), ON_SALE),
  moved: pro(ended("moved", null), ON_SALE),
  refunded: pro(ended("refunded"), ON_SALE),
  revoked: pro(ended("revoked"), ON_SALE),
  refundedAndUnreachable: pro(ended("refunded"), { unreachable: true }),
  licensedAndUnreachable: pro(held(), { unreachable: true }),
  box: pro(held({ kind: "box", id: "NRD-BOX-TEST-0001" })),
  hosted: pro(held({ kind: "hosted", id: null, checkedAt: null, automaticUpdates: null, owner: { name: "", email: "ana@example.com" } }), { install: "container" }),
} satisfies Record<string, LicenseStatus>;

export type StateName = keyof typeof STATES;
