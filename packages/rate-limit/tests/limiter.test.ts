/**
 * The brake, and the two ways a brake is worse than none.
 *
 * The two failure shapes worth testing are not "does it count". They are:
 *
 * 1. **It must not lock out the person it protects.** A login limiter keyed only by account is a way
 *    for anyone to lock a known username out by failing on purpose.
 * 2. **It must not become the outage.** A limiter keyed by something the caller chooses is itself a
 *    memory exhaustion, and one that starts refusing everybody when its own map fills has replaced
 *    the flood with a total failure.
 */

import { describe, expect, test } from "bun:test";
import { rateLimiter, retryAfterSeconds } from "../src/index.ts";
import { parseWindow } from "../src/window.ts";

/** A clock the test moves. */
function clock(start = 1_000_000) {
  let at = start;
  return { now: () => at, pass: (ms: number) => void (at += ms) };
}

describe("parseWindow", () => {
  test("reads the units it documents", () => {
    expect(parseWindow("500ms")).toBe(500);
    expect(parseWindow("30s")).toBe(30_000);
    expect(parseWindow("15m")).toBe(900_000);
    expect(parseWindow("1h")).toBe(3_600_000);
    expect(parseWindow(" 2m ")).toBe(120_000);
    expect(parseWindow(1234)).toBe(1234);
  });

  test("refuses what it cannot read rather than guessing", () => {
    for (const bad of ["", "15", "m", "1d", "-1m", "0s", "1.5m"]) {
      expect(() => parseWindow(bad)).toThrow();
    }
    expect(() => parseWindow(0)).toThrow();
    expect(() => parseWindow(-1)).toThrow();
  });
});

describe("one rule", () => {
  test("allows the burst, refuses the next, and says when to come back", () => {
    const time = clock();
    const limiter = rateLimiter([{ by: "token", limit: 3, window: "1m" }], { now: time.now });

    expect(limiter.check({ token: "t" })).toEqual({ ok: true, remaining: 2 });
    expect(limiter.check({ token: "t" })).toEqual({ ok: true, remaining: 1 });
    expect(limiter.check({ token: "t" })).toEqual({ ok: true, remaining: 0 });

    const refused = limiter.check({ token: "t" });
    expect(refused).toEqual({ ok: false, by: "token", retryAfterMs: 20_000 });
    // Another key is a different caller.
    expect(limiter.check({ token: "other" }).ok).toBe(true);
  });

  test("a refusal spends nothing, so retrying in a loop does not push recovery further out", () => {
    const time = clock();
    const limiter = rateLimiter([{ by: "token", limit: 1, window: "1m" }], { now: time.now });
    limiter.check({ token: "t" });
    for (let i = 0; i < 10; i += 1) {
      time.pass(1000);
      expect(limiter.check({ token: "t" }).ok).toBe(false);
    }
    time.pass(50_000);
    expect(limiter.check({ token: "t" }).ok).toBe(true);
  });

  test("refills continuously, at the limit per window", () => {
    const time = clock();
    const limiter = rateLimiter([{ by: "ip", limit: 2, window: "100ms" }], { now: time.now });
    limiter.check({ ip: "a" });
    limiter.check({ ip: "a" });
    expect(limiter.check({ ip: "a" }).ok).toBe(false);
    time.pass(50);
    expect(limiter.check({ ip: "a" }).ok).toBe(true);
    expect(limiter.check({ ip: "a" }).ok).toBe(false);
  });

  test("a limit of one is once per window, exactly", () => {
    const time = clock();
    const limiter = rateLimiter([{ by: "sender", limit: 1, window: "1m" }], { now: time.now });
    expect(limiter.check({ sender: "555" }).ok).toBe(true);
    time.pass(59_999);
    expect(limiter.check({ sender: "555" }).ok).toBe(false);
    time.pass(1);
    expect(limiter.check({ sender: "555" }).ok).toBe(true);
  });

  test("a limit that is not a positive whole number, no rules, or two rules on one subject are refused", () => {
    expect(() => rateLimiter([{ by: "ip", limit: 0, window: "1m" }])).toThrow();
    expect(() => rateLimiter([{ by: "ip", limit: 1.5, window: "1m" }])).toThrow();
    expect(() => rateLimiter([])).toThrow();
    expect(() => rateLimiter([{ by: "ip", limit: 1, window: "1m" }, { by: "ip", limit: 2, window: "1h" }])).toThrow();
  });
});

describe("several rules", () => {
  const signIn = (now: () => number) =>
    rateLimiter([{ by: "ip", limit: 3, window: "15m" }, { by: "account", limit: 2, window: "15m" }], { now });

  test("the first rule to refuse is the answer, named by its subject", () => {
    const time = clock();
    const limiter = signIn(time.now);
    expect(limiter.check({ ip: "1.2.3.4", account: "sam" }).ok).toBe(true);
    expect(limiter.check({ ip: "1.2.3.4", account: "sam" }).ok).toBe(true);
    expect(limiter.check({ ip: "1.2.3.4", account: "sam" })).toMatchObject({ ok: false, by: "account" });
    // The account refused it, but the address spent its third: one more from there is refused by the address.
    expect(limiter.check({ ip: "1.2.3.4", account: "kim" })).toMatchObject({ ok: false, by: "ip" });
  });

  test("an account is held from every address: a thousand addresses do not buy more guesses", () => {
    const limiter = signIn(clock().now);
    expect(limiter.check({ ip: "a", account: "sam" }).ok).toBe(true);
    expect(limiter.check({ ip: "b", account: "sam" }).ok).toBe(true);
    expect(limiter.check({ ip: "c", account: "sam" })).toMatchObject({ ok: false, by: "account" });
  });

  test("a call with only some keys spends only those rules", () => {
    const limiter = signIn(clock().now);
    for (let i = 0; i < 3; i += 1) expect(limiter.check({ ip: "a" }).ok).toBe(true);
    expect(limiter.check({ ip: "a" })).toMatchObject({ ok: false, by: "ip" });
    // The account rule was never spent.
    expect(limiter.check({ account: "sam" }).ok).toBe(true);
  });

  test("a call that names no rule of the limiter is the caller's mistake", () => {
    const limiter = rateLimiter([{ by: "ip", limit: 1, window: "1m" }]);
    expect(() => limiter.check({})).toThrow();
  });

  test("remaining is the tightest rule's", () => {
    const limiter = signIn(clock().now);
    expect(limiter.check({ ip: "a", account: "sam" })).toEqual({ ok: true, remaining: 1 });
  });
});

describe("the sign-in shape", () => {
  test("a refund keeps a successful sign-in from counting", () => {
    // The route checks before it knows whether the password was right. A person with the correct
    // password must not spend their own allowance, or a busy admin locks themselves out.
    const limiter = rateLimiter([{ by: "account", limit: 2, window: "15m" }], { now: clock().now });

    expect(limiter.check({ account: "gading" }).ok).toBe(true);
    limiter.refund({ account: "gading" });
    expect(limiter.check({ account: "gading" }).ok).toBe(true);
    expect(limiter.check({ account: "gading" }).ok).toBe(true);
    expect(limiter.check({ account: "gading" }).ok).toBe(false);
  });

  test("a reset clears the failures behind a person who got in, and only the rules it names", () => {
    const limiter = rateLimiter([{ by: "ip", limit: 2, window: "15m" }, { by: "account", limit: 2, window: "15m" }], { now: clock().now });
    limiter.check({ ip: "a", account: "gading" });
    limiter.check({ ip: "a", account: "gading" });
    expect(limiter.check({ account: "gading" }).ok).toBe(false);

    limiter.reset({ account: "gading" });
    expect(limiter.check({ account: "gading" }).ok).toBe(true);
    expect(limiter.check({ ip: "a" }).ok).toBe(false);
  });

  test("a refund on a key that was never seen does nothing", () => {
    const limiter = rateLimiter([{ by: "account", limit: 1, window: "15m" }]);
    limiter.refund({ account: "nobody" });
    expect(limiter.size()).toBe(0);
    expect(limiter.check({ account: "nobody" }).ok).toBe(true);
  });
});

describe("the map cannot be the attack", () => {
  test("idle keys are swept rather than accumulating", () => {
    const time = clock();
    const limiter = rateLimiter([{ by: "ip", limit: 1, window: "50ms" }], { maxKeys: 4, now: time.now });

    for (const key of ["a", "b", "c", "d"]) limiter.check({ ip: key });
    expect(limiter.size()).toBe(4);

    // Every bucket has refilled, so every one carries no information and is free to forget.
    time.pass(80);
    limiter.check({ ip: "e" });
    expect(limiter.size()).toBe(1);
  });

  test("a full map of live keys allows rather than refusing everybody", () => {
    // The failure this avoids: an attacker with a thousand addresses fills the map, and the limiter
    // starts refusing the one real customer. Allowed-and-untracked degrades; refusing does not.
    const limiter = rateLimiter([{ by: "ip", limit: 5, window: "1h" }], { maxKeys: 2, now: clock().now });

    limiter.check({ ip: "a" });
    limiter.check({ ip: "b" });
    expect(limiter.size()).toBe(2);

    expect(limiter.check({ ip: "c" }).ok).toBe(true);
    expect(limiter.size()).toBe(2);
    // And the keys it is already tracking keep their real counts.
    for (let i = 0; i < 4; i += 1) limiter.check({ ip: "a" });
    expect(limiter.check({ ip: "a" }).ok).toBe(false);
  });
});

describe("remaining", () => {
  test("says how many more would be allowed, by the tightest rule, and spends none", () => {
    const time = clock();
    const limiter = rateLimiter([{ by: "ip", limit: 3, window: "15m" }, { by: "account", limit: 2, window: "15m" }], { now: time.now });
    expect(limiter.remaining({ ip: "a", account: "sam" })).toBe(2);
    limiter.check({ ip: "a", account: "sam" });
    expect(limiter.remaining({ ip: "a", account: "sam" })).toBe(1);
    expect(limiter.remaining({ ip: "a" })).toBe(2);
    expect(limiter.remaining({ ip: "a", account: "sam" })).toBe(1);
    limiter.check({ account: "sam" });
    expect(limiter.remaining({ account: "sam" })).toBe(0);
    time.pass(8 * 60_000);
    expect(limiter.remaining({ account: "sam" })).toBe(1);
  });
});

describe("retryAfterSeconds", () => {
  test("whole seconds, rounded up, never zero", () => {
    expect(retryAfterSeconds({ retryAfterMs: 20_000 })).toBe(20);
    expect(retryAfterSeconds({ retryAfterMs: 1_001 })).toBe(2);
    expect(retryAfterSeconds({ retryAfterMs: 3 })).toBe(1);
  });
});
