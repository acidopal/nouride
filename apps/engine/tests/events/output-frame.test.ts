/**
 * A running call's last line of output on the event stream (1.11): the `output` frame, to a reader of that conversation
 * that asked for frames, with the call it is of, and written nowhere. The turn keeps the newest one while it runs, for
 * the live view (`GET /sessions/:id/live`), and none once it has ended.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { parseSse } from "@nouride/shared";
import { openDatabase, removePath, type SqliteDb } from "@nouride/runtime";
import { AuditLog } from "@/commons/audit.store.ts";
import { migrate } from "@/db/index.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { EventStore } from "@/modules/events/events.store.ts";
import { EventedTurnStore } from "@/modules/events/turn-events.store.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { mountControlRoutes } from "@/modules/web/control/index.ts";
import type { ControlDeps } from "@/modules/web/control/types.ts";
import { TurnRecorder, stepsInto } from "@/modules/turns/recorder.ts";
import { eventually } from "../wait.ts";

const TOKEN = "control-token-for-tests-0000000000";
let dir = "";
let db: SqliteDb;
let events: EventStore;
let turns: EventedTurnStore;
let app: Hono;

type Frame = { event?: string; data: Record<string, unknown> };
const readers: { cancel(): Promise<void> }[] = [];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "nouride-output-frame-"));
  db = openDatabase(join(dir, "t.db"));
  await migrate(db);
  events = new EventStore(db, Date.now, { strict: true });
  turns = new EventedTurnStore(db, events);
  app = new Hono();
  mountControlRoutes(app, {
    ctx: { config: structuredClone(DEFAULT_CONFIG), db, gateways: new Map(), startedAt: Date.now(), status: "ready", agentCount: 1, providerErrors: new Map() },
    token: TOKEN,
    audit: new AuditLog(db),
    users: new UserStore({ db }),
    files: {},
    events,
    local: { id: "web:dashboard" },
  } as unknown as ControlDeps);
});
afterEach(async () => {
  for (const reader of readers.splice(0)) await reader.cancel().catch(() => {});
  db.close();
  removePath(dir);
});

const get = (path: string) => app.request(`/api/control${path}`, { headers: { "x-nouride-token": TOKEN } }, { clientAddress: "203.0.113.10" });
const begin = (chatId: string) => TurnRecorder.begin(turns, { sessionId: "s", agentId: "nouva", gatewayId: "web:dashboard", chatId, prompt: "deploy it" })!;

async function reading(path: string): Promise<Frame[]> {
  const got: Frame[] = [];
  const reader = (await get(path)).body!.getReader();
  readers.push(reader);
  const source = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
  });
  void (async () => {
    for await (const frame of parseSse(source)) got.push({ ...(frame.event ? { event: frame.event } : {}), data: JSON.parse(frame.data) as Record<string, unknown> });
  })().catch(() => {});
  return got;
}

const live = (got: Frame[]) => eventually(() => got.some((frame) => frame.data.kind === "turn"), 2_000, "a turn of the reader's conversation");

describe("the `output` frame", () => {
  test("reaches a reader of that conversation that asked for frames, with its call, in order with the rows, and is written nowhere", async () => {
    const got = await reading("/events/stream?chat=c1&gateway=web:dashboard&tail=1&frames=1");
    const plain = await reading("/events/stream?chat=c1&gateway=web:dashboard&tail=1");
    const record = begin("c1");
    await live(got);
    await live(plain);
    record.step("tool", "exec bun run build", { callId: "a", name: "exec" });
    record.step("output", "bundling 412 modules", { callId: "a", name: "exec" });
    // Not a line of a call it cannot name.
    record.step("output", "a line of nothing");
    expect(turns.outputOf(record.id)).toEqual({ callId: "a", line: "bundling 412 modules" });
    record.step("tool_done", "exec ok · 9s", { callId: "a", name: "exec", error: false, outcome: "ok" });
    await eventually(() => got.some((frame) => frame.data.kind === "tool_done"), 2_000, "the call's result");
    await eventually(() => plain.some((frame) => frame.data.kind === "tool_done"), 2_000, "the call's result, read plain");
    const read = got.filter((frame) => frame.event !== "hello");
    expect(read.map((frame) => frame.event ?? frame.data.kind)).toEqual(["turn", "tool", "output", "tool_done"]);
    expect(read[2]).toEqual({ event: "output", data: { turnId: record.id, callId: "a", line: "bundling 412 modules" } });
    expect(plain.some((frame) => frame.event === "output")).toBe(false);
    expect(events.list({ limit: 100 }).map((row) => row.kind)).toEqual(["turn", "tool", "tool_done"]);
  });

  test("a helper's line is its call's, with no mark; none is kept once the turn ends, and none said after", async () => {
    const got = await reading("/events/stream?chat=c1&gateway=web:dashboard&tail=1&frames=1");
    const record = begin("c1");
    await live(got);
    stepsInto(turns, record.id, { via: "delegate", by: "nouva" })!("output", "3 of 9 pages read", { callId: "h1", name: "web_fetch" });
    await eventually(() => got.some((frame) => frame.event === "output"), 2_000, "the helper's line");
    expect(got.find((frame) => frame.event === "output")?.data).toEqual({ turnId: record.id, callId: "h1", line: "3 of 9 pages read" });
    record.finish({ status: "done", reply: "Read them." });
    expect(turns.outputOf(record.id)).toBeNull();
    record.step("output", "late", { callId: "h1", name: "web_fetch" });
    expect(turns.outputOf(record.id)).toBeNull();
    await eventually(() => got.some((frame) => frame.data.kind === "turn" && (frame.data.data as { phase?: string } | undefined)?.phase === "end"), 2_000, "the turn's end");
    expect(got.filter((frame) => frame.event === "output")).toHaveLength(1);
  });
});
