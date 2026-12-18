/**
 * The slow-down after wrong guesses: longer each time up to a ceiling, cleared by a right answer, forgotten after a
 * quiet while, and never a refusal.
 */

import { describe, expect, test } from "bun:test";
import { backoff } from "../src/index.ts";

function clock(start = 1_000_000) {
  let at = start;
  return { now: () => at, pass: (ms: number) => void (at += ms) };
}

describe("backoff", () => {
  test("no wait before a wrong answer, then doubling up to the ceiling", () => {
    const slow = backoff({ first: 250, most: 4000, forget: "10m", now: clock().now });
    expect(slow.delay("link")).toBe(0);
    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      slow.failed("link");
      waits.push(slow.delay("link"));
    }
    expect(waits).toEqual([250, 500, 1000, 2000, 4000, 4000, 4000]);
    // Another key's guesses are its own.
    expect(slow.delay("other")).toBe(0);
  });

  test("a right answer clears the key", () => {
    const slow = backoff({ first: 250, most: 4000, forget: "10m", now: clock().now });
    slow.failed("link");
    slow.failed("link");
    slow.cleared("link");
    expect(slow.delay("link")).toBe(0);
  });

  test("wrong answers are forgotten after a quiet while, not before", () => {
    const time = clock();
    const slow = backoff({ first: 250, most: 4000, forget: "10m", now: time.now });
    slow.failed("link");
    time.pass(10 * 60_000);
    expect(slow.delay("link")).toBe(250);
    time.pass(1);
    expect(slow.delay("link")).toBe(0);
  });

  test("past its most keys it starts over rather than growing with what callers choose", () => {
    const slow = backoff({ first: 250, most: 4000, forget: "10m", maxKeys: 2, now: clock().now });
    slow.failed("a");
    slow.failed("b");
    slow.failed("c");
    expect([slow.delay("a"), slow.delay("b"), slow.delay("c")]).toEqual([0, 0, 250]);
  });
});
