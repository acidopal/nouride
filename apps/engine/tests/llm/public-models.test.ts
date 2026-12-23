/**
 * What is known of a model its own endpoint says nothing of: the public list, asked at most daily and never waited for,
 * no more than the route takes, and the window a refusal stated.
 */

import { describe, expect, test } from "bun:test";
import { createProvider } from "@nouride/llm";
import type { ChatMessage } from "@nouride/shared";
import { publicModelsState } from "@/commons/daemon-state.ts";
import { ModelCatalog, statedBy } from "@/modules/llm/catalog.ts";
import { TurnExecutor } from "@/modules/llm/executor/index.ts";
import { PublicModels, type KeptPublicModels } from "@/modules/llm/public-models.ts";
import type { AgentToolset } from "@/modules/tools/registry.ts";
import { AutoApprovalGate, fakeAgent, stateRows } from "../helpers.ts";
import { eventually } from "../wait.ts";

const HOUR = 60 * 60 * 1000;
const LIST = { openai: { models: { "gpt-6-astra": { limit: { context: 1_050_000, input: 922_000, output: 128_000 } }, tiny: { limit: { context: 32_000, output: 32_000 } } } } };

function publicModels(answer: () => Response, kept: KeptPublicModels | null = null) {
  const seen = { asked: 0, requests: [] as { url: string; init: RequestInit }[], saved: [] as KeptPublicModels[] };
  const clock = { at: 1_000_000_000 };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.asked += 1;
    seen.requests.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  return { models: new PublicModels({ kept: { load: () => kept, save: (read) => void seen.saved.push(read) }, fetchImpl, now: () => clock.at }), seen, clock };
}

/** A gateway's catalog with its listing read, beside a public list that is already there. */
async function known(baseUrl: string, models: Record<string, unknown>[]) {
  const kept = { load: () => ({ at: 0, models: { "gpt-6-astra": [922_000, 128_000], tiny: [32_000, 32_000] } }) as KeptPublicModels, save: () => {} };
  const catalog = new ModelCatalog({
    endpointFor: () => ({ kind: "openai", baseUrl, apiKey: "k" }),
    fetchImpl: (async () => Response.json({ data: models })) as unknown as typeof fetch,
    publicModels: new PublicModels({ kept, now: () => 1 }),
  });
  await catalog.listing("gw");
  return catalog;
}

describe("the public list", () => {
  test("is not waited for, is asked once for turns at once, and not again for a day", async () => {
    const { models, seen, clock } = publicModels(() => Response.json(LIST));
    expect(models.limitsOf("codex:gpt-6-astra")).toBeNull();
    expect(models.limitsOf("codex:gpt-6-astra")).toBeNull();
    await eventually(() => models.limitsOf("codex:gpt-6-astra")?.window === 922_000, 2_000, "the list to be read");
    clock.at += 23 * HOUR;
    models.limitsOf("other");
    expect(seen.asked).toBe(1);
    clock.at += HOUR;
    models.limitsOf("other");
    expect(seen.asked).toBe(2);
  });

  test("is a plain request for a public file: no body, no name of the model or the install in it", async () => {
    const { models, seen } = publicModels(() => Response.json(LIST));
    models.limitsOf("a-model-of-my-own");
    await eventually(() => seen.saved.length === 1, 2_000, "the list to be kept");
    expect(seen.requests[0]!.url).toBe("https://models.dev/api.json");
    expect(Object.keys(seen.requests[0]!.init).sort()).toEqual(["headers", "signal"]);
    expect(seen.requests[0]!.init.headers).toEqual({ accept: "application/json" });
  });

  test("that cannot be read leaves the last one standing, and is asked again after an hour", async () => {
    const kept = { at: 0, models: { "gpt-6-astra": [922_000, 128_000] } } as KeptPublicModels;
    const { models, seen, clock } = publicModels(() => new Response("down", { status: 503 }), kept);
    models.limitsOf("x");
    await eventually(() => seen.asked === 1, 2_000, "the list to be asked for");
    expect(models.limitsOf("gpt-6-astra")?.window).toBe(922_000);
    clock.at += HOUR - 1;
    models.limitsOf("x");
    expect(seen.asked).toBe(1);
    clock.at += 1;
    models.limitsOf("x");
    expect(seen.asked).toBe(2);
    expect(seen.saved).toEqual([]);
  });

  test("is kept in the daemon's own state: the next boot answers from it at once, and an entry that does not read is left out", async () => {
    const rows = stateRows();
    publicModelsState(rows).save({ at: 5, models: { "gpt-6-astra": [922_000, 128_000] } });
    expect(publicModelsState(rows).load()).toEqual({ at: 5, models: { "gpt-6-astra": [922_000, 128_000] } });
    const damaged = publicModelsState({ get: () => JSON.stringify({ at: 5, models: { a: [1_000, 0], b: "x", c: [0, 1], d: [1] } }), set: () => {} });
    expect(damaged.load()).toEqual({ at: 5, models: { a: [1_000, 0] } });
    expect(publicModelsState({ get: () => "[1]", set: () => {} }).load()).toBeNull();
  });
});

describe("a model its endpoint states nothing of", () => {
  test("through a route that states less for its other models, holds no more than they do; through one that states nothing, the list's", async () => {
    const catalog = await known("https://gw.test/v1", [{ id: "codex:gpt-6-luna", context_window: 272_000 }, { id: "kiro:claude-opus-5.5", context_window: 1_000_000 }]);
    expect(catalog.unstated("gw", "codex:gpt-6-astra")).toEqual({ listed: 922_000, ceiling: 272_000, local: false });
    expect(catalog.unstated("gw", "openai:gpt-6-astra")).toEqual({ listed: 922_000, ceiling: null, local: false });
  });

  test("on the person's own model server is not looked up: what is served there is cut to what the machine holds", async () => {
    for (const address of ["http://127.0.0.1:11434/v1", "http://192.168.0.9:11434/v1", "http://ollama:11434/v1", "http://[::1]:11434/v1", "http://nas.local/v1"]) {
      const catalog = await known(address, [{ id: "gpt-6-astra" }]);
      expect(catalog.unstated("gw", "gpt-6-astra")).toEqual({ listed: null, ceiling: null, local: true });
      expect(catalog.outputNow("gw", "gpt-6-astra")).toBeNull();
    }
    // A gateway on this machine that states windows is not a model server.
    expect((await known("http://127.0.0.1:18256/v1", [{ id: "codex:gpt-6-luna", context_window: 272_000 }])).unstated("gw", "x").local).toBe(false);
  });

  test("has the list's longest reply, never more than a quarter of the window", async () => {
    const catalog = await known("https://gw.test/v1", [{ id: "gpt-6-astra" }, { id: "tiny" }]);
    expect(catalog.outputNow("gw", "gpt-6-astra")).toBe(128_000);
    expect(catalog.outputNow("gw", "tiny")).toBe(8_000);
    expect(catalog.outputNow("gw", "nobody-knows")).toBeNull();
  });
});

describe("a window a refusal stated", () => {
  test("is what the next turn is planned for, for that model of that profile, until the profile is forgotten", async () => {
    const catalog = await known("https://gw.test/v1", [{ id: "stated", context_window: 1_000_000 }]);
    catalog.overflowed("gw", "gpt-6-astra", "This model's maximum context length is 400000 tokens.");
    catalog.overflowed("gw", "stated", "prompt is too long: 700000 tokens > 500000 maximum");
    catalog.overflowed("gw", "other", "Your input exceeds the context window of this model.");
    expect(catalog.unstated("gw", "gpt-6-astra").ceiling).toBe(400_000);
    expect(catalog.windowNow("gw", "stated")).toBe(500_000);
    expect(catalog.unstated("gw", "other").ceiling).toBeNull();
    catalog.forget("gw");
    expect(catalog.unstated("gw", "gpt-6-astra").ceiling).toBeNull();
  });

  test("end to end: a provider refuses a request as too long, and the turn's catalog has the figure from its words", async () => {
    const catalog = await known("https://gw.test/v1", []);
    // By what the request holds, as a provider does: the same one asked again is refused again.
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      if (String(init.body).includes("question 0")) return Response.json({ error: { message: "This model's maximum prompt length is 131072 but the request contains 537812 tokens." } }, { status: 400 });
      return Response.json({ choices: [{ message: { content: "answered" }, finish_reason: "stop" }] });
    }) as unknown as typeof fetch;
    const agent = fakeAgent();
    agent.config.llm = { ...agent.config.llm, provider: "gw", model: "brand-new-model" };
    const history: ChatMessage[] = Array.from({ length: 8 }, (_, i) => [
      { role: "user" as const, content: `question ${i}: ${"q".repeat(2_500)}`, timestamp: i * 2 },
      { role: "assistant" as const, content: `answer ${i}: ${"a".repeat(2_500)}`, timestamp: i * 2 + 1 },
    ]).flat();
    const result = await new TurnExecutor({
      llm: {
        streaming: { enabled: false, typingIndicator: false, progressInChat: false },
        limits: { maxToolIterations: 4, maxTokensPerTurn: 4096 },
        context: { maxContextRatio: 0.8, truncationStrategy: "sliding_window", preserveRecentTurns: 1, summaryModel: undefined, compactAtRatio: 0.9, preserveRecentToolResults: 3 },
      } as never,
      approvals: new AutoApprovalGate(),
      timezone: "UTC",
      commands: [],
      ...statedBy(catalog, "gw"),
    }).run({
      agent,
      provider: createProvider({ kind: "openai", baseUrl: "https://gw.test/v1", apiKey: "k", http: { fetchImpl, sleep: async () => {} } }),
      toolset: { definitions: [], get: () => undefined, requiresApproval: () => false, parallelSafe: () => false, gate: () => undefined, blockedPatterns: [] } as unknown as AgentToolset,
      history,
      userMessage: { role: "user", content: "go on", timestamp: 100 },
      gateway: "web", gatewayId: "web:dashboard", chatId: "chat-1", chatType: "dm", sessionId: "s1", senderId: "u1",
    });
    expect(result.text).toBe("answered");
    expect(catalog.unstated("gw", "brand-new-model").ceiling).toBe(131_072);
  });
});
