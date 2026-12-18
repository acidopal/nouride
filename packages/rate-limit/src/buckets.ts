/**
 * One rule's count: a token bucket per key, in memory.
 *
 * ## A token bucket, not a fixed window
 *
 * A fixed window lets twice the limit through across a boundary — 60 at 11:59:59 and 60 at 12:00:00
 * — and it punishes the shape real callers have: a CI system fires five requests when a build ends
 * and nothing for an hour. A bucket that refills continuously allows the burst up to `limit` and
 * then holds the sustained rate at exactly `limit` per window, which is what the number on the
 * config line is supposed to mean. A limit of one is "once per window", exactly.
 *
 * ## It is in memory, and that is a decision
 *
 * One process, one bucket map. A restart forgets every count, which is a real weakness against a
 * patient attacker and the right trade anyway: the alternative is a database write on every request
 * to the routes that exist to absorb floods. Persisting it would make the flood cheaper to amplify,
 * not more expensive.
 *
 * The map is bounded. A limiter keyed by something the caller chooses is itself a way to exhaust
 * memory, so full buckets — which is what an idle key becomes — are swept before a new key can grow
 * the map past `maxKeys`.
 */

export type Taken = { ok: true; remaining: number } | { ok: false; retryAfterMs: number };

export interface Buckets {
  take(key: string): Taken;
  /** Whole tokens the key has now, spending none. */
  left(key: string): number;
  refund(key: string): void;
  reset(key: string): void;
  size(): number;
}

/** One key's bucket. `tokens` is fractional: refill is continuous, not per-tick. */
interface Bucket {
  tokens: number;
  at: number;
}

export function buckets(limit: number, windowMs: number, maxKeys: number, now: () => number): Buckets {
  const perMs = limit / windowMs;
  const held = new Map<string, Bucket>();

  /** Tokens now, capped at the burst depth. Not written back — callers decide what to keep. */
  const filled = (bucket: Bucket, at: number): number => Math.min(limit, bucket.tokens + (at - bucket.at) * perMs);

  /**
   * Make room, by dropping keys that have refilled completely.
   *
   * A full bucket carries no information: the next `take` on that key would produce exactly what a
   * missing key produces. So they are free to forget, and they are the only ones — dropping a
   * partially spent bucket would hand an attacker a way to clear their own count by flooding with
   * fresh keys.
   */
  const sweep = (at: number): void => {
    for (const [key, bucket] of held) {
      if (filled(bucket, at) >= limit) held.delete(key);
    }
  };

  return {
    take(key) {
      const at = now();
      const existing = held.get(key);

      if (!existing) {
        if (held.size >= maxKeys) {
          sweep(at);
          // Still full: every key is mid-window, so the map is under real pressure rather than
          // holding stale entries. Allowed and untracked — see `maxKeys`.
          if (held.size >= maxKeys) return { ok: true, remaining: limit - 1 };
        }
        held.set(key, { tokens: limit - 1, at });
        return { ok: true, remaining: limit - 1 };
      }

      const tokens = filled(existing, at);
      if (tokens < 1) {
        // Nothing spent: a refused request must not push the recovery time further out, or a client
        // that retries in a loop can never get in again.
        existing.at = at;
        existing.tokens = tokens;
        return { ok: false, retryAfterMs: Math.ceil((1 - tokens) / perMs) };
      }

      existing.tokens = tokens - 1;
      existing.at = at;
      return { ok: true, remaining: Math.floor(existing.tokens) };
    },

    left(key) {
      const bucket = held.get(key);
      return bucket ? Math.floor(filled(bucket, now())) : limit;
    },

    refund(key) {
      const bucket = held.get(key);
      if (!bucket) return;
      const at = now();
      bucket.tokens = Math.min(limit, filled(bucket, at) + 1);
      bucket.at = at;
    },

    reset(key) {
      held.delete(key);
    },

    size() {
      return held.size;
    },
  };
}
