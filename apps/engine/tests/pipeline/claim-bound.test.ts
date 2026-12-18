/**
 * The claim table has a hard ceiling.
 *
 * A claim collapses the copies of one message that every bot in a room is handed. It was swept only of claims older
 * than its TTL, so a burst inside one minute — a busy room, a flood — kept every one and grew past the cap; the
 * bound held only for traffic slower than the TTL.
 */

import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { LoadedAgent, MessageEnvelope } from "@nouride/shared";
import { Admission } from "@/modules/pipeline/admission.ts";
import { CLAIM_MAX_ENTRIES } from "@/modules/pipeline/deps.ts";
import type { PipelineDeps } from "@/modules/pipeline/deps.ts";

const message = (id: string): MessageEnvelope => ({ id, gateway: "telegram", gatewayId: "telegram:a", chatId: "room", chatType: "group" }) as MessageEnvelope;

describe("the claim table", () => {
  test("stays at its cap through a burst inside one TTL, and the newest claims hold", () => {
    const admission = new Admission({} as PipelineDeps);
    for (let i = 0; i < CLAIM_MAX_ENTRIES + 500; i += 1) expect(admission.claim(message(`m${i}`), "nouva")).toBe(true);
    expect(admission.claimEntries()).toBeLessThanOrEqual(CLAIM_MAX_ENTRIES);
    // The copies a claim is for arrive within milliseconds: the newest are what must still collapse.
    expect(admission.claim(message(`m${CLAIM_MAX_ENTRIES + 499}`), "nouva")).toBe(false);
    expect(admission.claim(message(`m${CLAIM_MAX_ENTRIES + 400}`), "nouva")).toBe(false);
  });
});

/**
 * The per-sender limit counts a sender on one connection: the same id on another connection is somebody else, and
 * one sender over the limit holds back nobody but themselves.
 */
describe("the per-sender limit", () => {
  afterEach(() => setSystemTime());

  test("refuses a sender past it, not another sender, not the same id on another connection, and lets them back", () => {
    const admission = new Admission({ config: { people: [], security: { rateLimit: { messagesPerMinute: 2 } } } } as unknown as PipelineDeps);
    const from = (senderId: string, gatewayId = "telegram:nova") => ({ ...message("m"), senderId, gatewayId }) as MessageEnvelope;
    setSystemTime(new Date("2026-10-17T10:00:00Z"));
    expect([admission.withinRateLimit(from("555")), admission.withinRateLimit(from("555")), admission.withinRateLimit(from("555"))]).toEqual([true, true, false]);
    expect(admission.withinRateLimit(from("777"))).toBe(true);
    expect(admission.withinRateLimit(from("555", "discord:nova"))).toBe(true);
    setSystemTime(new Date("2026-10-17T10:00:30Z"));
    expect(admission.withinRateLimit(from("555"))).toBe(true);
  });
});

describe("telling a sender to slow down", () => {
  afterEach(() => setSystemTime());

  test("once a minute, not once a message; another sender is told their own", () => {
    const admission = new Admission({ config: { people: [], security: { rateLimit: { messagesPerMinute: 1 } } } } as unknown as PipelineDeps);
    const from = (senderId: string) => ({ ...message("m"), senderId }) as MessageEnvelope;
    setSystemTime(new Date("2026-10-17T10:00:00Z"));
    expect([admission.tellsSlowDown(from("555")), admission.tellsSlowDown(from("555")), admission.tellsSlowDown(from("777"))]).toEqual([true, false, true]);
    setSystemTime(new Date("2026-10-17T10:00:59Z"));
    expect(admission.tellsSlowDown(from("555"))).toBe(false);
    setSystemTime(new Date("2026-10-17T10:01:00.500Z"));
    expect(admission.tellsSlowDown(from("555"))).toBe(true);
  });
});

/**
 * The daemon's own events — a mission's turn, a job's end, an answered approval, a restart's resume — are all
 * `nouride:system` on one connection (0.8.1). Counted as a sender, a few at once shared one budget; checked against a
 * pack's allowlist, every one was refused: a mission stayed running for good, a job's report was lost.
 */
describe("the daemon's own events", () => {
  const system = { ...message("w"), senderId: "nouride:system" } as MessageEnvelope;

  test("are not counted against a rate limit; a person still is", () => {
    const admission = new Admission({ config: { people: [], security: { rateLimit: { messagesPerMinute: 1 } } } } as unknown as PipelineDeps);
    for (let i = 0; i < 5; i += 1) expect(admission.withinRateLimit(system)).toBe(true);
    const person = { ...message("p"), senderId: "555" } as MessageEnvelope;
    expect([admission.withinRateLimit(person), admission.withinRateLimit(person)]).toEqual([true, false]);
  });

  test("pass a pack's allowlist; a person not on it still does not", () => {
    const admission = new Admission({} as PipelineDeps);
    const agent = { config: { senderAllowlist: ["boss"] } } as unknown as LoadedAgent;
    expect(admission.senderAuthorized(agent, system)).toBe(true);
    expect(admission.senderAuthorized(agent, { ...message("p"), senderId: "stranger" } as MessageEnvelope)).toBe(false);
  });
});
