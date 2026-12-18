/**
 * A brake for something a caller does: one or more rules, each counting against one thing about the caller.
 *
 * ```ts
 * const signIn = rateLimiter([
 *   { by: "ip", limit: 30, window: "15m" },
 *   { by: "account", limit: 10, window: "15m" },
 * ]);
 * const verdict = signIn.check({ ip: address, account: name });
 * ```
 *
 * ## What `by` is, and why it is not one answer
 *
 * The hard question is what to count against, and it is decided by **what the attacker cannot change**:
 *
 * - **A webhook: the token.** Not the IP. The token *is* the credential, so it is the thing being abused, and it is
 *   the thing a legitimate caller keeps. Counting by IP gets both ends wrong: a CI runner and a crawler behind the
 *   same NAT share a limit they have no relationship to, and an attacker with the URL rotates addresses for free.
 * - **A login: the address *and* the account, whichever trips first.** Per-IP alone lets somebody spray one password
 *   across every account they can name from one host — each account sees a single attempt. Per-account alone is
 *   worse than useless: anyone can lock a known username out by failing on purpose, so the limiter becomes the
 *   denial of service. Two rules, and the account rule is deliberately the looser of the two, because a person who
 *   has genuinely forgotten their password must not be locked out by someone else's guessing.
 *
 * So `by` names what the key passed for a rule means, so the log line and the error say something true. One rule per
 * subject in a limiter: the keys are given by subject.
 *
 * ## Rules are spent in order, and a refusal stops there
 *
 * `check` spends one on each rule whose key it is given, first to last, and answers the first refusal. What an earlier
 * rule spent stays spent: a request refused by the account rule still came from that address. Put the rule that is
 * cheaper to be refused by first — at a sign-in, the address.
 *
 * A caller gives only the keys it has: a sign-in by device token has an address and no account name, and spends the
 * address rule alone. A check that names no rule of the limiter is a mistake in the caller, and throws.
 */

import { buckets, type Buckets } from "./buckets.ts";
import { parseWindow } from "./window.ts";

/** What a rule counts against. `route` is the route as a whole, whoever calls it: one button a whole box shares. */
export type RateLimitSubject = "token" | "ip" | "account" | "user" | "session" | "sender" | "chat" | "route";

export interface RateLimitRule {
  by: RateLimitSubject;
  /** How many are allowed per window, and the depth of the burst. */
  limit: number;
  /** `"30s"`, `"15m"`, `"1h"`, or milliseconds. */
  window: string | number;
}

export interface RateLimiterOptions {
  /**
   * Most distinct keys a rule holds at once. Beyond it, idle keys are dropped and — if none are idle — the new key is
   * allowed without being tracked, because a limiter that starts refusing everybody once its own map is full has
   * turned into the outage it was preventing.
   */
  maxKeys?: number;
  /** The clock: a test moves its own. */
  now?: () => number;
}

export type RateLimitVerdict = { ok: true; remaining: number } | { ok: false; retryAfterMs: number; by: RateLimitSubject };

/** The keys of one call, by subject: only the limiter's own subjects. */
export type RateLimitKeys<S extends RateLimitSubject> = Partial<Record<S, string>>;

export interface RateLimiter<S extends RateLimitSubject> {
  /** Spend one on each rule given a key, in order. Nothing is spent on a rule that refuses. */
  check(keys: RateLimitKeys<S>): RateLimitVerdict;
  /** How many more `check` would allow now, by the tightest rule given a key, spending none: "3 tries left". */
  remaining(keys: RateLimitKeys<S>): number;
  /**
   * Give one back on each rule given a key.
   *
   * For the sign-in shape: a *successful* sign-in should not count against the person who just proved who they are,
   * or a busy admin locks themselves out of their own dashboard. Only failures should accumulate, and the route knows
   * which it was only after the check has already happened.
   */
  refund(keys: RateLimitKeys<S>): void;
  /** Drop the keys entirely — a successful sign-in clearing the account's failures. */
  reset(keys: RateLimitKeys<S>): void;
  /** How many keys the rules hold between them. For tests and for a health line. */
  size(): number;
}

const DEFAULT_MAX_KEYS = 10_000;

export function rateLimiter<const R extends readonly RateLimitRule[]>(rules: R, options: RateLimiterOptions = {}): RateLimiter<R[number]["by"]> {
  type S = R[number]["by"];
  if (rules.length === 0) throw new Error("a rate limiter needs at least one rule");
  const now = options.now ?? Date.now;
  const held: { by: S; counts: Buckets }[] = [];
  for (const rule of rules) {
    if (!Number.isInteger(rule.limit) || rule.limit <= 0) throw new Error(`the ${rule.by} rule: limit must be a positive integer, got ${rule.limit}`);
    if (held.some((one) => one.by === rule.by)) throw new Error(`two rules by ${rule.by}: a limiter has one rule per subject`);
    held.push({ by: rule.by, counts: buckets(rule.limit, parseWindow(rule.window), options.maxKeys ?? DEFAULT_MAX_KEYS, now) });
  }
  const given = (keys: RateLimitKeys<S>) => held.flatMap((rule) => (keys[rule.by] === undefined ? [] : [{ ...rule, key: keys[rule.by] as string }]));

  return {
    check(keys) {
      const spent = given(keys);
      if (spent.length === 0) throw new Error(`no key for any rule of this limiter (${held.map((rule) => rule.by).join(", ")})`);
      let remaining = Infinity;
      for (const rule of spent) {
        const taken = rule.counts.take(rule.key);
        if (!taken.ok) return { ok: false, retryAfterMs: taken.retryAfterMs, by: rule.by };
        remaining = Math.min(remaining, taken.remaining);
      }
      return { ok: true, remaining };
    },
    remaining(keys) {
      const asked = given(keys);
      if (asked.length === 0) throw new Error(`no key for any rule of this limiter (${held.map((rule) => rule.by).join(", ")})`);
      return Math.min(...asked.map((rule) => rule.counts.left(rule.key)));
    },
    refund(keys) {
      for (const rule of given(keys)) rule.counts.refund(rule.key);
    },
    reset(keys) {
      for (const rule of given(keys)) rule.counts.reset(rule.key);
    },
    size() {
      return held.reduce((sum, rule) => sum + rule.counts.size(), 0);
    },
  };
}

/** A refusal's wait in whole seconds, at least one: what a `Retry-After` header says. */
export function retryAfterSeconds(verdict: { retryAfterMs: number }): number {
  return Math.max(1, Math.ceil(verdict.retryAfterMs / 1000));
}
