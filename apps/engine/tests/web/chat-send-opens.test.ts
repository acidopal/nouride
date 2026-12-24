/**
 * A new conversation is its sender's from the message that begins it (`SessionStore.keepOpened`, `/chat/send`).
 *
 * `/chat/send` answers at once with the conversation's id, and the page goes there and asks what stands beside a
 * chat: its plan, what it is answered with, its page. A conversation was found by its row, written when its first turn
 * ends, or by that turn's record. A message with a file is held for the rest of its burst before it is a turn, so for
 * that long the id named nothing: each of the three was answered "not there", in the browser's console as a failed
 * request, and none was asked again until the turn ended. Seen in the dev sandbox with a voice note as a new chat's
 * first message.
 *
 * Over the real pipeline and the dashboard's own gateway, so the wait is the batcher's own.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { sessionIdFor } from "@nouride/shared";
import { LocalGateway } from "@/modules/gateways/local.ts";
import { NotesStore } from "@/modules/notes/store.ts";
import { RoomStore } from "@/modules/rooms/rooms.store.ts";
import { registerActiveArtifactRoutes } from "@/modules/web/control/routes/active-artifact.ts";
import { registerChatRoutes } from "@/modules/web/control/routes/chat.ts";
import { registerChatChoiceRoutes } from "@/modules/web/control/routes/chat-choices.ts";
import { registerNotesRoutes } from "@/modules/web/control/routes/notes.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";

const LOCAL = "web:dashboard";
const PEOPLE = [
  { key: "gading", name: "Gading", ids: ["web:u1"] },
  { key: "rina", name: "Rina", ids: ["web:u2"] },
  { key: "sari", name: "Sari", ids: ["web:u4"] },
];
const ACCOUNTS = {
  gading: { kind: "user", actor: "gading", role: "admin", user: { id: "u1", username: "gading", displayName: "", role: "admin" } },
  rina: { kind: "user", actor: "rina", role: "operator", user: { id: "u2", username: "rina", displayName: "", role: "operator" } },
  sari: { kind: "user", actor: "sari", role: "operator", user: { id: "u4", username: "sari", displayName: "", role: "operator" } },
} as const;
type Who = keyof typeof ACCOUNTS;

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanup.splice(0).reverse()) undo();
});

/** A daemon with one agent, `nouva`, the dashboard's chat, and what the page asks beside a chat. */
async function daemon() {
  const local = new LocalGateway();
  const bench: Bench = await pipelineBench({ turns: Array.from({ length: 4 }, (_, n) => ({ text: `answer ${n + 1}` })), gateways: [local] });
  cleanup.push(bench.dispose);
  bench.pipeline.attach();
  const file = join(bench.dataDir, "voice-note.txt");
  writeFileSync(file, "a note, read aloud");
  const deps = {
    local,
    sessions: bench.sessions,
    turns: bench.turns,
    registry: bench.registry,
    pipeline: bench.pipeline,
    providers: bench.providers,
    rooms: new RoomStore(bench.db),
    notes: new NotesStore(join(bench.dataDir, "notes")),
    // What the page uploaded: this one file.
    uploads: { holds: (path: string) => path === file, markSent: () => undefined },
    audit: { record: () => undefined },
    ctx: { config: { daemon: { ...bench.config.daemon, orchestrator: "nouva" }, people: PEOPLE } },
  };
  let as: Who = "rina";
  const app = new Hono<{ Variables: { principal: unknown } }>();
  app.use("*", async (c, next) => {
    c.set("principal", ACCOUNTS[as]);
    await next();
  });
  for (const register of [registerChatRoutes, registerChatChoiceRoutes, registerNotesRoutes, registerActiveArtifactRoutes]) register(app as never, deps as never);
  const call = async (who: Who, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    as = who;
    const res = await app.request(path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  /** What the page asks beside a chat, and how each was answered. */
  const beside = async (who: Who, id: string) => {
    const asked = [`/sessions/${id}/notes`, `/chat/choices?session=${id}`, `/sessions/${id}/artifact`];
    return await Promise.all(asked.map(async (path) => (await call(who, "GET", path)).status));
  };
  const withFile = { attachments: [{ path: file, mimeType: "text/plain", filename: "voice-note.txt" }] };
  return { bench, call, beside, withFile };
}

describe("a new conversation's first message", () => {
  test("with a file, held before it is a turn: its id names the conversation at once, to its sender and to nobody else", async () => {
    const h = await daemon();
    const sent = await h.call("rina", "POST", "/chat/send", { agent: "nouva", text: "what does it say?", ...h.withFile });
    expect(sent.status).toBe(200);
    const id = String(sent.body.sessionId);
    // Held for the rest of its burst: no turn of it yet, and the conversation is there, not started, hers.
    expect(h.bench.turns.latestForSession(id)).toBeNull();
    expect(h.bench.sessions.find(id)).toMatchObject({ id, agentId: "nouva", gatewayId: LOCAL, startedAt: 0, openedBy: "web:u2" });
    expect(await h.beside("rina", id)).toEqual([200, 200, 200]);
    // Another member is answered as for a conversation that is not there, and cannot send into it.
    expect(await h.beside("sari", id)).toEqual([404, 404, 404]);
    expect((await h.call("sari", "POST", "/chat/send", { sessionId: id, text: "me too" })).status).toBe(404);
    // A second message of hers before the turn goes into the same conversation.
    expect((await h.call("rina", "POST", "/chat/send", { sessionId: id, text: "and how long is it?" })).body.sessionId).toBe(id);

    // The burst's wait over, its turn runs: the conversation starts, and is still hers.
    await h.bench.pipeline.idle();
    expect(h.bench.turns.latestForSession(id)).toMatchObject({ status: "done", senderId: "u2" });
    const started = h.bench.sessions.find(id)!;
    expect(started.openedBy).toBe("web:u2");
    expect(started.startedAt).toBeGreaterThan(0);
    expect(await h.beside("rina", id)).toEqual([200, 200, 200]);
    expect(await h.beside("sari", id)).toEqual([404, 404, 404]);
  }, 20_000);

  test("with words alone: the same, before its turn has written anything", async () => {
    const h = await daemon();
    const sent = await h.call("rina", "POST", "/chat/send", { agent: "nouva", text: "halo" });
    const id = String(sent.body.sessionId);
    expect(h.bench.sessions.find(id)).toMatchObject({ startedAt: 0, openedBy: "web:u2" });
    expect(await h.beside("rina", id)).toEqual([200, 200, 200]);
    await h.bench.pipeline.idle();
    expect(h.bench.sessions.find(id)).toMatchObject({ openedBy: "web:u2" });
  }, 20_000);

  test("a message into a conversation that is there makes it nobody's new: an admin writing into one whose opener is not known", async () => {
    const h = await daemon();
    const key = { agentId: "nouva", gatewayId: LOCAL, chatId: "web-old" };
    // Started long ago, its turns gone: nothing says who opened it.
    h.bench.sessions.save(key, [{ role: "user", content: "an old question", timestamp: 1 }], 1);
    const id = sessionIdFor(key);
    expect(h.bench.sessions.find(id)?.openedBy).toBeUndefined();
    expect((await h.call("gading", "POST", "/chat/send", { sessionId: id, text: "still there?", ...h.withFile })).status).toBe(200);
    expect(h.bench.sessions.find(id)?.openedBy).toBeUndefined();
    await h.bench.pipeline.idle();
  }, 20_000);
});

describe("a message into a conversation whose first turn is still running", () => {
  test("from an admin, into another person's: the conversation stays that person's", async () => {
    const h = await daemon();
    const key = { agentId: "nouva", gatewayId: LOCAL, chatId: "web-hers" };
    const id = sessionIdFor(key);
    // Her first turn runs: its record names her, and the row is written when it ends.
    const turn = h.bench.turns.begin({ sessionId: id, ...key, senderId: "u2", prompt: "a long question" })!;
    expect(h.bench.sessions.find(id)).toBeNull();
    expect((await h.call("gading", "POST", "/chat/send", { sessionId: id, text: "one more thing", ...h.withFile })).status).toBe(200);
    // No row of the admin's making: the turn still says whose it is.
    expect(h.bench.sessions.find(id)).toBeNull();
    expect(await h.beside("rina", id)).toEqual([200, 200, 200]);
    h.bench.turns.finish(turn, { status: "done", reply: "an answer" });
    await h.bench.pipeline.idle();
    expect(h.bench.sessions.find(id)?.openedBy).toBe("web:u2");
  }, 20_000);
});

describe("the row a first message writes", () => {
  test("takes its opener where a choice wrote the row a moment before, and leaves a started or an owned conversation as it is", async () => {
    const h = await daemon();
    const sessions = h.bench.sessions;
    const at = (chatId: string) => ({ agentId: "nouva", gatewayId: LOCAL, chatId });
    const opener = (chatId: string) => sessions.find(sessionIdFor(at(chatId)))?.openedBy;

    // A model picked on the page comes with the first message and writes the row first, nobody's.
    sessions.keepModel(at("web-picked"), "other-model");
    expect(opener("web-picked")).toBeUndefined();
    sessions.keepOpened(at("web-picked"), "web:u2");
    expect(sessions.find(sessionIdFor(at("web-picked")))).toMatchObject({ startedAt: 0, openedBy: "web:u2" });
    expect(sessions.choices(sessionIdFor(at("web-picked"))).model).toBe("other-model");

    // Somebody's already: the first person stays.
    sessions.keepOpened(at("web-picked"), "web:u4");
    expect(opener("web-picked")).toBe("web:u2");

    // Started: not claimed.
    sessions.save(at("web-started"), [{ role: "user", content: "hello", timestamp: 1 }], 1);
    sessions.keepOpened(at("web-started"), "web:u4");
    expect(opener("web-started")).toBeUndefined();

    // A caller that is nobody (the control token with no sender): the row, nobody's.
    sessions.keepOpened(at("web-token"), undefined);
    expect(sessions.find(sessionIdFor(at("web-token")))).toMatchObject({ startedAt: 0 });
    expect(opener("web-token")).toBeUndefined();
  });
});
