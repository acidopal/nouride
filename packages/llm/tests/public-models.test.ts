/** The public model list read down to two numbers a model, and a model found in it by the names agents use. */

import { describe, expect, test } from "bun:test";
import { publicLimits, readPublicModels } from "../src/index.ts";

const list = readPublicModels({
  openai: { models: { "gpt-6-astra": { limit: { context: 1_050_000, input: 922_000, output: 128_000 } } } },
  azure: { models: { "gpt-6-astra": { limit: { context: 1_050_000, input: 922_000, output: 128_000 } } } },
  reseller: { models: { "openai/gpt-6-astra": { limit: { context: 400_000, output: 32_000 } } } },
  anthropic: { models: { "claude-opus-5-5": { limit: { context: 1_000_000, output: 128_000 } } } },
  tied: { models: { "a/even": { limit: { context: 500_000 } }, "b/even": { limit: { context: 200_000 } } } },
  broken: { models: { none: {}, zero: { limit: { context: 0 } }, words: { limit: { context: "1M" } } } },
  empty: null,
})!;

describe("the public model list", () => {
  test("a model's figure is the one most providers agree on, what a request may hold before what holds the reply too", () => {
    expect(publicLimits(list, "gpt-6-astra")).toEqual({ window: 922_000, output: 128_000 });
  });

  test("two that tie: the smaller, and no longest reply where the list states none", () => {
    expect(publicLimits(list, "even")).toEqual({ window: 200_000, output: null });
  });

  test("a model is found under a route's prefix, a vendor's, dots for dashes, an effort, a snapshot's date and a variant", () => {
    for (const id of ["codex:gpt-6-astra", "openai/gpt-6-astra", "gpt-6-astra-high", "openai/gpt-6-astra:free"]) expect(publicLimits(list, id)?.window).toBe(922_000);
    for (const id of ["kiro:claude-opus-5.5", "claude-opus-5-5-20261101", "copilot:claude-opus-5.5-thinking-high"]) expect(publicLimits(list, id)?.window).toBe(1_000_000);
  });

  test("one it does not have is none: another version, a word every object has, an entry that did not read", () => {
    for (const id of ["gpt-7-astra", "constructor", "none", "zero", "words", ""]) expect(publicLimits(list, id)).toBeNull();
  });

  test("what is not such a list is null, so the last one that was stands", () => {
    for (const body of [null, "x", [], {}, { openai: {} }, { error: "down" }]) expect(readPublicModels(body)).toBeNull();
  });
});
