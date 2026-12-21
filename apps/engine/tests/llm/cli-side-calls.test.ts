/**
 * The side calls Nouride makes around an agent a coding CLI answers (a steering reply, an image read, a skill learned,
 * the memory pass, a side question, a conversation's name) run on the install's models, never on the `[llm]` its pack
 * kept from when a model answered it. Live: an agent's pack still named a model its gateway had stopped serving, and
 * every steering reply and learning pass after an update failed with a 401 nobody was shown. The rule is held here,
 * and through each call's own path beside its other tests.
 */

import { describe, expect, test } from "bun:test";
import { tierModel, tiersOf } from "@nouride/shared";
import { readImage } from "@/modules/attachments/vision.ts";
import { forSideCalls } from "@/modules/llm/providers.ts";
import { fakeAgent } from "../helpers.ts";

const INSTALL = { provider: "main", model: "m-default", smallModel: "m-small", highModel: "m-high", maxTokens: 0, temperature: 0.4, fallbacks: [{ provider: "spare", model: "m-spare" }] };
const LEFT = { provider: "old", model: "left-over", smallModel: "left-small", highModel: "left-high", maxTokens: 512, temperature: 1, contextWindow: 8_192, fallbacks: [{ provider: "old", model: "left-spare" }] };

const onCli = (llm: Record<string, unknown> = LEFT) => fakeAgent({ config: { ...fakeAgent().config, llm: { ...fakeAgent().config.llm, ...llm }, external: { cli: "claude-code", model: "opus", smallModel: "haiku" } } });

describe("an agent as Nouride's side calls read it", () => {
  test("one a coding CLI answers is read with the install's provider, model, tiers and fallbacks: nothing of its pack's `[llm]`", () => {
    const read = forSideCalls(onCli(), INSTALL);
    expect(read.config.llm).toEqual({ provider: "main", model: "m-default", maxTokens: 0, temperature: 0.4, fallbacks: [{ provider: "spare", model: "m-spare" }] });
    // Its tiers are the install's, then: the pack's own lighter and stronger models named another endpoint's.
    expect((["default", "small", "high"] as const).map((tier) => tierModel(tiersOf(read.config), INSTALL, tier))).toEqual(["m-default", "m-small", "m-high"]);
    // What is not its model is as it was: who it is, and the CLI that answers it.
    expect([read.config.id, read.config.external, read.persona]).toEqual([onCli().config.id, onCli().config.external, onCli().persona]);
  });

  test("on an install that names no provider the calls are its CLI's, on the CLI's models, as for one that never had a model", () => {
    for (const install of [undefined, { provider: "" }, { provider: "", model: "stray" }]) {
      const read = forSideCalls(onCli(), install);
      expect([read.config.llm.provider, read.config.llm.model, read.config.llm.fallbacks]).toEqual(["", "", undefined]);
      expect((["default", "small", "high"] as const).map((tier) => tierModel(tiersOf(read.config), install ?? { provider: "" }, tier))).toEqual(["opus", "haiku", "opus"]);
    }
  });

  test("one a model answers is itself: its own `[llm]` is what it runs on", () => {
    const agent = fakeAgent({ config: { ...fakeAgent().config, llm: { ...fakeAgent().config.llm, ...LEFT } } });
    expect(forSideCalls(agent, INSTALL)).toBe(agent);
  });
});

describe("an image read for an agent a coding CLI answers", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const reading = (imageModel: string) => {
    const asked: { profile: string; model: string }[] = [];
    const deps = {
      config: { media: { readImages: true, maxImageBytes: 5_000_000, imageModel }, llm: { defaults: INSTALL } },
      registry: { get: () => onCli() },
      providers: { get: (profile: string) => ({ chat: async ({ model }: { model: string }) => (asked.push({ profile, model }), { text: "A chart.", usage: { inputTokens: 1, outputTokens: 1 } }) }) },
    } as never;
    return { asked, read: () => readImage(deps, { agentId: "nouva", bytes: PNG, mimeType: "image/png" }) };
  };

  test("is asked of the install's model on the install's provider, and of the install's tier where `image_model` names one", async () => {
    const own = reading("");
    expect(await own.read()).toEqual({ description: "A chart." });
    expect(own.asked).toEqual([{ profile: "main", model: "m-default" }]);
    const small = reading("small");
    await small.read();
    expect(small.asked).toEqual([{ profile: "main", model: "m-small" }]);
    // A model the setting names is itself, on the install's provider.
    const named = reading("vision-one");
    await named.read();
    expect(named.asked).toEqual([{ profile: "main", model: "vision-one" }]);
  });
});
