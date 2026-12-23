/**
 * A side call that cannot be answered is said where a person looks (`llm/side-trouble.ts`): once for its agent and its
 * job, on `/status` for the agent's page and in `nouride doctor`, however many messages met it.
 *
 * Live: an agent's steering replies failed for a day on a model its gateway no longer served, a 401 each time. The
 * person read "Got it" under every message and nothing said why no line of the agent's followed. These run real calls
 * through the watch into the real log table, and read back what it wrote.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { addLogSink, type ChatParams, type LLMProvider } from "@nouride/shared";
import { createProvider } from "@nouride/llm";
import { Hono } from "hono";
import type { AgentRegistry } from "@nouride/persona";
import type { DaemonContext } from "@/commons/context.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { readImage } from "@/modules/attachments/vision.ts";
import { mountControlRoutes } from "@/modules/web/control/index.ts";
import type { ControlDeps } from "@/modules/web/control/types.ts";
import { removePath, type SqliteDb } from "@nouride/runtime";
import { openAndMigrate } from "@/db/index.ts";
import { LogStore } from "@/commons/logs.store.ts";
import { helperChecks } from "@/cli/commands/doctor-checks.ts";
import { sideCallTrouble, watched } from "@/modules/llm/side-trouble.ts";
import { fakeAgent, tempDir } from "../helpers.ts";

const TOKEN = "control-token-for-tests-0000000000";
let db: SqliteDb;
let dataDir: string;
let logs: LogStore | undefined;
// One sink for the file, written to the test's store while it has one.
addLogSink((entry) => logs?.sink(entry));

beforeEach(async () => {
  dataDir = tempDir("side-trouble");
  db = await openAndMigrate(join(dataDir, "test.db"));
  logs = new LogStore(db);
});

afterEach(() => {
  logs?.stop();
  logs = undefined;
  db.close();
  removePath(dataDir);
});

/** What a gateway answers a call with: a status and its body, or a connection that drops. */
type Fails = { status: number; body: string } | "drops";
const REFUSED: Fails = { status: 401, body: '{"error":{"message":"invalid api key for gemini-gone"}}' };
const BUSY: Fails = { status: 503, body: '{"error":{"message":"overloaded"}}' };

/**
 * A real client in front of a gateway that fails with what `state.fails` holds and answers otherwise, a stream too:
 * the failure is classified as `postJson` classifies one live.
 */
function provider(state: { fails?: Fails }): LLMProvider {
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    // As a real fetch does with a signal already ended.
    if (init.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
    if (state.fails === "drops") throw new Error("socket hang up");
    if (state.fails) return new Response(state.fails.body, { status: state.fails.status });
    if ((JSON.parse(String(init.body)) as { stream?: boolean }).stream) {
      return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return createProvider({ kind: "openai", baseUrl: "https://nougate.test/v1", apiKey: "k", http: { fetchImpl, sleep: async () => {}, maxAttempts: 1, baseDelayMs: 1 } });
}

const agent = (id: string) => fakeAgent({ config: { ...fakeAgent().config, id, llm: { ...fakeAgent().config.llm, provider: "main", model: "m-default" } } });
const ask = (with_: LLMProvider, model = "gemini-gone") => with_.chat({ model, messages: [{ role: "user", content: "hi" }] } as ChatParams).then(() => "answered", () => "failed");

const read = (now = Date.now()) => {
  logs!.flush();
  return sideCallTrouble(logs!, now);
};

describe("a side call that cannot be answered, read back", () => {
  test("a credential refused on every message is one entry for its agent and its job: how often, the model, the provider's words", async () => {
    const state: { fails?: Fails } = { fails: REFUSED };
    const steering = watched(provider(state), "steering reply", agent("nouva"));
    // The failure still reaches the caller, as it came.
    await expect(steering.chat({ model: "gemini-gone", messages: [] } as unknown as ChatParams)).rejects.toThrow(/401/);
    expect([await ask(steering), await ask(steering)]).toEqual(["failed", "failed"]);

    const [trouble, ...more] = read();
    expect(more).toEqual([]);
    expect(trouble).toMatchObject({ job: "steering reply", agentId: "nouva", count: 3, model: "main/gemini-gone" });
    expect(trouble!.last).toContain("invalid api key for gemini-gone");
    expect(trouble!.summary).toBe("nouva: its quick reply to a message sent while it works could not be answered 3 time(s) in the last 24 h, the last on main/gemini-gone");

    // Doctor says it once, with the provider's words and what to change.
    const checks = helperChecks(read(), Date.now());
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ level: "warn", message: trouble!.summary });
    expect(checks[0]!.hint).toContain("invalid api key for gemini-gone");
    expect(checks[0]!.hint).toContain("Models page");
  });

  test("a failure that passes by itself is not kept: a busy provider, a dropped connection, a stop", async () => {
    for (const fails of [BUSY, { status: 504, body: "no response" }, { status: 429, body: '{"error":{"message":"slow down"}}' }, "drops"] as Fails[]) {
      expect(await ask(watched(provider({ fails }), "steering reply", agent("nouva")))).toBe("failed");
    }
    // A stop: the turn moved on before the line came.
    const stopped = new AbortController();
    stopped.abort();
    const late = watched(provider({}), "steering reply", agent("nouva")).chat({ model: "m", messages: [], signal: stopped.signal } as unknown as ChatParams);
    expect(await late.then(() => "answered", () => "failed")).toBe("failed");
    expect(read()).toEqual([]);
  });

  test("answered again, it is over; what fails after that is a new trouble, counted from there", async () => {
    const state: { fails?: Fails } = { fails: REFUSED };
    const learning = watched(provider(state), "learning", agent("nouva"));
    await ask(learning);
    await ask(learning);
    expect(read().map((trouble) => trouble.count)).toEqual([2]);
    delete state.fails;
    await ask(learning);
    await ask(learning);
    expect(read()).toEqual([]);
    state.fails = REFUSED;
    await ask(learning);
    expect(read().map((trouble) => [trouble.job, trouble.count])).toEqual([["learning", 1]]);
  });

  test("an answer is written once after a failure and once after a start: never a line per call", async () => {
    // An agent no other test asks for: what was said of one is kept for as long as the process runs.
    const naming = watched(provider({}), "name", agent("asked-here-alone"));
    for (let n = 0; n < 5; n++) await ask(naming);
    logs!.flush();
    expect(logs!.query({ component: "llm.side-call" })).toHaveLength(1);
  });

  test("each agent's and each job's is its own, and one answered does not clear another", async () => {
    const state: { fails?: Fails } = { fails: REFUSED };
    await ask(watched(provider(state), "steering reply", agent("nouva")));
    await ask(watched(provider(state), "steering reply", agent("nix")));
    await ask(watched(provider(state), "image", agent("nix")), "vision-gone");
    await ask(watched(provider({}), "side question", agent("nix")));
    expect(read().map((trouble) => `${trouble.agentId}: ${trouble.job} on ${trouble.model}`).sort()).toEqual(["nix: image on main/vision-gone", "nix: steering reply on main/gemini-gone", "nouva: steering reply on main/gemini-gone"]);
  });

  test("a call that streams is watched as one that does not: a side question's", async () => {
    const state: { fails?: Fails } = { fails: REFUSED };
    const side = watched(provider(state), "side question", agent("nouva"));
    const drain = async () => {
      for await (const _chunk of side.stream({ model: "gemini-gone", messages: [] } as unknown as ChatParams)) void _chunk;
    };
    await expect(drain()).rejects.toThrow(/401/);
    expect(read().map((trouble) => [trouble.job, trouble.count])).toEqual([["side question", 1]]);
    delete state.fails;
    await drain();
    expect(read()).toEqual([]);
  });

  test("`/status` carries it beside the install's own helper trouble, with its agent: what the agent's page and doctor read", async () => {
    await ask(watched(provider({ fails: REFUSED }), "steering reply", agent("nouva")));
    logs!.flush();
    const anything: unknown = new Proxy(function () {}, { get: (_target, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => "" : anything), apply: () => anything });
    const app = new Hono();
    mountControlRoutes(app, {
      ctx: { config: structuredClone(DEFAULT_CONFIG), machine: { cores: 4, memoryBytes: 4 * 1024 ** 3 }, gateways: new Map(), startedAt: Date.now(), status: "ready", providerErrors: new Map() } as unknown as DaemonContext,
      token: TOKEN,
      registry: { all: () => [], pins: () => [], status: () => "running", loadFailures: () => [], enabled: () => [], get: () => undefined } as unknown as AgentRegistry,
      pipeline: anything,
      providers: anything,
      approvals: anything,
      logStore: logs,
    } as unknown as ControlDeps);
    const response = await app.request("/api/control/status", { headers: { "x-nouride-token": TOKEN } }, { clientAddress: "203.0.113.10" });
    const { helpers } = (await response.json()) as { helpers: Record<string, unknown>[] };
    expect(helpers).toHaveLength(1);
    expect(helpers[0]).toMatchObject({ job: "steering reply", agentId: "nouva", count: 1, model: "main/gemini-gone" });
  });

  test("an image that cannot be read for such a reason is the agent's trouble, as its steering reply's is", async () => {
    const deps = { config: { media: { readImages: true, maxImageBytes: 5_000_000, imageModel: "vision-gone" } }, registry: { get: () => agent("nouva") }, providers: { get: () => provider({ fails: REFUSED }) } } as never;
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    expect(await readImage(deps, { agentId: "nouva", bytes: png, mimeType: "image/png" })).toEqual({ error: "could not be read by vision-gone" });
    expect(read().map((trouble) => [trouble.agentId, trouble.job, trouble.model])).toEqual([["nouva", "image", "main/vision-gone"]]);
  });

  test("a day later it is gone: a job that was never asked again does not stay on the page", async () => {
    await ask(watched(provider({ fails: REFUSED }), "steering reply", agent("nouva")));
    expect(read()).toHaveLength(1);
    expect(read(Date.now() + 25 * 60 * 60_000)).toEqual([]);
  });
});
