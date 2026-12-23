/** The window a provider's refusal states, told apart from the other figures the same sentences hold. */

import { expect, test } from "bun:test";
import { statedInOverflow } from "../src/index.ts";

test.each([
  ["This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.", 128_000],
  ["prompt is too long: 210000 tokens > 200000 maximum", 200_000],
  ["input length and `max_tokens` exceed context limit: 188240 + 21333 > 200000, decrease input length", 200_000],
  ["The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).", 1_048_576],
  ["This model's maximum prompt length is 131072 but the request contains 537812 tokens.", 131_072],
  ["Input tokens exceed the configured limit of 272,000 tokens. Your messages resulted in 300,000 tokens.", 272_000],
  ["the request exceeds the available context size (4096 tokens), try increasing it", 4_096],
])("%s", (message, tokens) => {
  expect(statedInOverflow(message)).toBe(tokens);
});

test.each([
  "Your input exceeds the context window of this model.",
  "max_tokens is too large: 200000. This model supports at most 128000 completion tokens",
  "maximum model output tokens 8192",
  "Rate limit reached: maximum context 30000 tokens per minute",
])("states no window: %s", (message) => {
  expect(statedInOverflow(message)).toBeNull();
});
