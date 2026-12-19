/**
 * A slow-down after wrong guesses: each wrong answer for a key makes the next check wait longer, doubling from
 * `first` up to `most`. Slowed, never locked — a refusal would let anyone who knows the key lock its rightful user
 * out, where a wait only makes guessing slow. A right answer clears the key; one left alone for `forget` starts over.
 *
 * For a secret checked where there is no account and no stable address to count against: a shared page's password,
 * guessed at from anywhere.
 */

import { parseWindow } from "./window.ts";

export interface BackoffOptions {
  /** The wait after the first wrong answer, in milliseconds. */
  first: number;
  /** The longest wait. */
  most: number;
  /** How long a key's wrong answers are remembered after the last one: `"10m"`, or milliseconds. */
  forget: string | number;
  /** Most keys remembered; past it every key starts over, rather than the map growing with what callers choose. */
  maxKeys?: number;
  /** The clock: a test moves its own. */
  now?: () => number;
}

export interface Backoff {
  /** How long to wait before checking this key's next answer, in milliseconds: 0 for none. */
  delay(key: string): number;
  /** A wrong answer for the key. */
  failed(key: string): void;
  /** A right answer: the key's wrong answers are forgotten. */
  cleared(key: string): void;
}

const DEFAULT_MAX_KEYS = 5000;

export function backoff(options: BackoffOptions): Backoff {
  const now = options.now ?? Date.now;
  const forgetMs = parseWindow(options.forget);
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const wrongs = new Map<string, { count: number; at: number }>();
  return {
    delay(key) {
      const before = wrongs.get(key);
      if (!before) return 0;
      if (now() - before.at > forgetMs) {
        wrongs.delete(key);
        return 0;
      }
      return Math.min(options.most, options.first * 2 ** (before.count - 1));
    },
    failed(key) {
      if (wrongs.size >= maxKeys) wrongs.clear();
      wrongs.set(key, { count: (wrongs.get(key)?.count ?? 0) + 1, at: now() });
    },
    cleared(key) {
      wrongs.delete(key);
    },
  };
}
