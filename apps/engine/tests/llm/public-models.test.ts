/**
 * What is known of a model its own endpoint says nothing of: the list of models Nouverse keeps, asked at most daily and
 * never waited for, no more than the route takes, and the window a refusal stated.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { createProvider } from "@nouride/llm";
import { addLogSink, type ChatMessage, type LogEntry } from "@nouride/shared";
import { publicModelsState } from "@/commons/daemon-state.ts";
import { ModelCatalog, statedBy } from "@/modules/llm/catalog.ts";
import { TurnExecutor } from "@/modules/llm/executor/index.ts";
import { PublicModels, publicModelsFromEnvironment, type KeptPublicModels } from "@/modules/llm/public-models.ts";
import type { AgentToolset } from "@/modules/tools/registry.ts";
import { AutoApprovalGate, fakeAgent, stateRows } from "../helpers.ts";
import { eventually } from "../wait.ts";

/** What was logged of a list that could not be read. A test that leaves one asked for waits for its line. */
const said: LogEntry[] = [];
addLogSink((entry) => void (entry.component === "llm.public-models" && said.push(entry)));
beforeEach(() => void (said.length = 0));

const HOUR = 60 * 60 * 1000;
const ADDRESS = "https://list.test/model-catalog";
/** As the service has it: each model's window and longest reply, and what a route gives one where that is known. */
const LIST = {
  models: {
    "gpt-6-astra": [922_000, 128_000],
    "gpt-6-astra-fast": [872_000, 128_000],
    "claude-opus-5-5": [1_000_000, 128_000],
    "gpt-oss": [131_072, 131_072],
    tiny: [32_000, 32_000],
    unsaid: [200_000, 0],
  },
  routes: { codex: { "gpt-6-astra": [272_000, 128_000] }, copilot: { "claude-opus-5-5": [168_000, 64_000] } },
  syncedAt: "2026-12-23T06:00:00.000Z",
};
const KEPT: KeptPublicModels = { address: ADDRESS, at: 0, list: LIST };
const answered = (payload: unknown) => Response.json({ success: true, message: "OK", payload, error: null });

/** A list with what was kept of it, whose address answers `answer`, and what it was asked and kept. */
function publicModels(answer: () => Response, kept: KeptPublicModels | null = null) {
  const seen = { asked: 0, requests: [] as { url: string; init: RequestInit }[], saved: [] as KeptPublicModels[] };
  const clock = { at: 1_000_000_000 };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.asked += 1;
    seen.requests.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  const deps = { kept: { load: () => kept, save: (read: KeptPublicModels) => void seen.saved.push(read) }, fetchImpl, now: () => clock.at };
  return { models: new PublicModels({ ...deps, address: ADDRESS }), deps, seen, clock };
}

/** What a list kept from before says of a model, its address never answering. */
const listed = (model: string, list: unknown = LIST) =>
  new PublicModels({ address: ADDRESS, kept: { load: () => ({ ...KEPT, list }), save: () => {} }, fetchImpl: (() => new Promise(() => {})) as unknown as typeof fetch, now: () => 1 }).limitsOf(model);

/** A gateway's catalog with its listing read, beside a public list that is already there. */
async function known(baseUrl: string, models: Record<string, unknown>[]) {
  const catalog = new ModelCatalog({
    endpointFor: () => ({ kind: "openai", baseUrl, apiKey: "k" }),
    fetchImpl: (async () => Response.json({ data: models })) as unknown as typeof fetch,
    publicModels: { limitsOf: (model) => listed(model) },
  });
  await catalog.listing("gw");
  return catalog;
}

describe("the public list", () => {
  test("is not waited for, is asked once for turns at once, and not again for a day", async () => {
    const { models, seen, clock } = publicModels(() => answered(LIST));
    expect(models.limitsOf("gpt-6-astra")).toBeNull();
    expect(models.limitsOf("gpt-6-astra")).toBeNull();
    await eventually(() => models.limitsOf("gpt-6-astra")?.window === 922_000, 2_000, "the list to be read");
    clock.at += 23 * HOUR;
    models.limitsOf("other");
    expect(seen.asked).toBe(1);
    clock.at += HOUR;
    models.limitsOf("other");
    expect(seen.asked).toBe(2);
  });

  test("is Nouverse's, another an operator named, or none", () => {
    const { deps, seen } = publicModels(() => answered(LIST));
    for (const env of [{}, { NOURIDE_MODEL_CATALOG_URL: " http://192.168.0.9:9000/model-catalog " }]) publicModelsFromEnvironment(env, deps)!.limitsOf("x");
    expect(seen.requests.map((request) => request.url)).toEqual(["https://service.nouverse.tech/model-catalog", "http://192.168.0.9:9000/model-catalog"]);
    for (const empty of ["", "  "]) expect(publicModelsFromEnvironment({ NOURIDE_MODEL_CATALOG_URL: empty }, deps)).toBeUndefined();
  });

  test("is asked for whole, in a plain request: no body, no name of the model or the install in it", async () => {
    const { models, seen } = publicModels(() => answered(LIST));
    models.limitsOf("a-model-of-my-own");
    await eventually(() => seen.saved.length === 1, 2_000, "the list to be kept");
    expect(seen.requests[0]!.url).toBe(ADDRESS);
    expect(Object.keys(seen.requests[0]!.init).sort()).toEqual(["headers", "signal"]);
    expect(seen.requests[0]!.init.headers).toEqual({ accept: "application/json" });
  });

  test("that cannot be read leaves the last one standing, however old, and is asked again after an hour", async () => {
    const { models, seen, clock } = publicModels(() => new Response("down", { status: 503 }), KEPT);
    clock.at += 90 * 24 * HOUR;
    models.limitsOf("x");
    await eventually(() => seen.asked === 1, 2_000, "the list to be asked for");
    expect(models.limitsOf("gpt-6-astra")?.window).toBe(922_000);
    clock.at += HOUR - 1;
    models.limitsOf("x");
    expect(seen.asked).toBe(1);
    clock.at += 1;
    models.limitsOf("x");
    expect(seen.asked).toBe(2);
    await eventually(() => said.length === 2, 2_000, "both failures to be logged");
    expect(seen.saved).toEqual([]);
  });

  test("that cannot be read is said with why and how to turn it off, by its host alone: an address can hold a password", async () => {
    const { deps } = publicModels(() => new Response("down", { status: 503 }));
    for (const address of ["https://someone:hidden@list.test/model-catalog", "not an address"]) new PublicModels({ ...deps, address }).limitsOf("x");
    await eventually(() => said.length === 2, 2_000, "both failures to be logged");
    const hint = "NOURIDE_MODEL_CATALOG_URL names another list, or, set empty, none";
    expect(said.map((entry) => entry.data)).toEqual(["list.test", "not an address"].map((host) => ({ host, error: "Error: HTTP 503", hint })));
  });

  test("answered as something else, or empty as it is before the service first read its sources, is not one", async () => {
    const answers = [
      () => answered({ models: {}, routes: {}, syncedAt: null }),
      () => answered({ models: LIST.models }),
      () => answered({ models: Object.keys(LIST.models), routes: {} }),
      () => Response.json({ success: false, message: "Too many requests", payload: null, error: null }),
      () => Response.json(LIST),
      () => Response.json(null),
      () => new Response("<html>a login page</html>"),
    ];
    for (const answer of answers) {
      const { models, seen, clock } = publicModels(answer, KEPT);
      said.length = 0;
      models.limitsOf("x");
      await eventually(() => said.length === 1, 2_000, "the answer to be refused");
      expect(models.limitsOf("gpt-6-astra")?.window).toBe(922_000);
      expect(seen.saved).toEqual([]);
      // As any that failed: not asked again at once, but an hour on.
      expect(seen.asked).toBe(1);
      clock.at += HOUR;
      models.limitsOf("x");
      expect(seen.asked).toBe(2);
      await eventually(() => said.length === 2, 2_000, "the second answer to be refused");
    }
  });

  test("is kept in the daemon's own state: the next boot answers from it at once, unless it was another address's", async () => {
    const rows = stateRows();
    const first = publicModels(() => answered(LIST));
    const boot = (address: string) => new PublicModels({ ...first.deps, address, kept: publicModelsState(rows) });
    boot(ADDRESS).limitsOf("x");
    await eventually(() => rows.get("public-models") !== null, 2_000, "the list to be kept");
    expect(boot(ADDRESS).limitsOf("codex:gpt-6-astra")).toEqual({ window: 272_000, output: 128_000 });
    expect(first.seen.asked).toBe(1);
    expect(boot("https://another.test/model-catalog").limitsOf("codex:gpt-6-astra")).toBeNull();
    expect(first.seen.asked).toBe(2);
    // A restart does not make it younger: one started again every night still asks once a day.
    first.clock.at += 24 * HOUR;
    expect(boot(ADDRESS).limitsOf("codex:gpt-6-astra")?.window).toBe(272_000);
    expect(first.seen.asked).toBe(3);
  });

  test("kept damaged is none", () => {
    for (const row of ["[1]", "null", JSON.stringify({ at: 5, models: LIST.models }), JSON.stringify({ ...KEPT, at: "today" })]) {
      expect(publicModelsState({ get: () => row, set: () => {} }).load()).toBeNull();
    }
    for (const list of ["x", null, [], { models: LIST.models }]) expect(listed("gpt-6-astra", list)).toBeNull();
  });

  test("an entry that does not read is left out, and what the service adds to one is not read", () => {
    const models = { good: [1_000, 0], more: [2_000, 500, "since"], words: "x", nothing: [0, 1], half: [1.5, 1], one: [1], text: ["9000", 1], less: [9_000, -1] };
    const list = { models, routes: { codex: { good: [1_500, 10], words: "x" }, broken: null } };
    expect(listed("good", list)).toEqual({ window: 1_000, output: null });
    expect(listed("more", list)).toEqual({ window: 2_000, output: 500 });
    expect(listed("codex:good", list)).toEqual({ window: 1_500, output: 10 });
    expect(listed("broken:good", list)).toEqual({ window: 1_000, output: null });
    for (const id of ["words", "codex:words", "nothing", "half", "one", "text", "less"]) expect(listed(id, list)).toBeNull();
  });
});

describe("a model in the list", () => {
  const window = (id: string) => listed(id)?.window ?? null;

  test("has what its own route gives it, else what it has anywhere", () => {
    expect(listed("codex:gpt-6-astra")).toEqual({ window: 272_000, output: 128_000 });
    expect(listed("copilot:claude-opus-5.5")).toEqual({ window: 168_000, output: 64_000 });
    // A route the list has nothing for, a model that route has nothing for, and no route.
    for (const id of ["kiro:gpt-6-astra", "My.Proxy:gpt-6-astra", "copilot:gpt-6-astra", "openai/gpt-6-astra", "gpt-6-astra"]) expect(window(id)).toBe(922_000);
    expect(listed("unsaid")).toEqual({ window: 200_000, output: null });
  });

  test("is found under a vendor's name, dots for dashes, an effort, a snapshot's date, a variant and a size", () => {
    for (const id of ["openai/gpt-6-astra:free", "OpenAI/GPT-6_Astra", "gpt-6-astra-high", "gpt-6-astra-2026-11-01", "gpt-6-astra@eu", "openrouter:openai/gpt-6-astra:free"]) expect(window(id)).toBe(922_000);
    for (const id of ["claude-opus-5.5", "claude-opus-5-5-20261101", "kiro:claude-opus-5.5-thinking-high"]) expect(window(id)).toBe(1_000_000);
    for (const id of ["copilot:claude-opus-5.5-thinking-high", "copilot:anthropic/claude-opus-5.5"]) expect(window(id)).toBe(168_000);
    expect(window("gpt-oss:120b")).toBe(131_072);
    // What follows the colon is the model only after a route: `tiny` is one of the list's own.
    expect(window("openai/gpt-6-astra:tiny")).toBe(922_000);
    expect(window("codex:gpt-6-astra:free")).toBe(272_000);
  });

  test("is found with any word a gateway puts after its name", () => {
    for (const word of ["none", "minimal", "low", "medium", "high", "xhigh", "max", "thinking", "fast", "latest", "preview", "free"]) expect(window(`claude-opus-5-5-${word}`)).toBe(1_000_000);
    expect(window("claude-opus-5-5-mini")).toBeNull();
  });

  test("listed with a suffix of its own is that one", () => {
    expect(window("gpt-6-astra-fast")).toBe(872_000);
    expect(window("gpt-6-astra-fast-high")).toBe(872_000);
  });

  test("it does not have is none: another version, a word every object has, nothing", () => {
    for (const id of ["gpt-7-astra", "codex:gpt-7-astra", "constructor", "constructor:name", "codex:constructor", "codex", "", ":"]) expect(listed(id)).toBeNull();
  });
});

describe("a model its endpoint states nothing of", () => {
  test("holds no more than its route states for others; through a route that states nothing, the list's", async () => {
    const catalog = await known("https://gw.test/v1", [{ id: "codex:gpt-6-luna", context_window: 200_000 }, { id: "kiro:claude-opus-5.5", context_window: 1_000_000 }]);
    expect(catalog.unstated("gw", "codex:gpt-6-astra")).toEqual({ listed: 272_000, ceiling: 200_000, local: false });
    expect(catalog.unstated("gw", "kiro:gpt-6-astra")).toEqual({ listed: 922_000, ceiling: 1_000_000, local: false });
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
    expect(catalog.outputNow("gw", "copilot:claude-opus-5.5")).toBe(42_000);
    for (const model of ["unsaid", "nobody-knows"]) expect(catalog.outputNow("gw", model)).toBeNull();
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
