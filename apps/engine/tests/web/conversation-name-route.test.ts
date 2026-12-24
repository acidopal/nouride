/**
 * A conversation's name as a person gives it (`PUT /sessions/:id/title`), over the real stores and routes. Theirs is
 * the one every list shows and finds it by, the automatic one never writes over it, and emptied it gives that one
 * back. Whoever may delete a conversation may name it, a private chat on a chat app too; a room, a group and a mission
 * have a name of their own.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Hono } from "hono";
import { removePath } from "@nouride/runtime";
import { sessionIdFor } from "@nouride/shared";
import type { SessionSummary, Transcript } from "@nouride/wire";
import { openAndMigrate } from "@/db/index.ts";
import { ChatEventStore } from "@/modules/chat-events/chat-events.store.ts";
import { RoomMessageStore } from "@/modules/chat-events/room-messages.store.ts";
import { MISSION_GATEWAY_ID } from "@/modules/missions/gateway.ts";
import { RoomStore } from "@/modules/rooms/rooms.store.ts";
import { SessionStore } from "@/modules/sessions/sessions.store.ts";
import { registerChatRoutes } from "@/modules/web/control/routes/chat.ts";
import { registerConversationNameRoutes } from "@/modules/web/control/routes/conversation-name.ts";
import { registerConversationRoutes } from "@/modules/web/control/routes/conversations.ts";
import { tempDir, turnStore } from "../helpers.ts";

const LOCAL = "web:dashboard";
const PEOPLE = [
  { key: "gading", name: "Gading", ids: ["web:u1", "telegram:814"] },
  { key: "rina", name: "Rina", ids: ["web:u2"] },
];
const ACCOUNTS = {
  gading: { kind: "user", actor: "gading", role: "admin", user: { id: "u1", username: "gading", displayName: "", role: "admin" } },
  rina: { kind: "user", actor: "rina", role: "operator", user: { id: "u2", username: "rina", displayName: "", role: "operator" } },
} as const;

const HERE = { agentId: "nouva", gatewayId: LOCAL, chatId: "web-r" };
const HIS = { agentId: "nouva", gatewayId: LOCAL, chatId: "web-g" };
const ON_TELEGRAM = { agentId: "nouva", gatewayId: "telegram:nouva", chatId: "814" };
const GROUP = { agentId: "nouva", gatewayId: "telegram:nouva", chatId: "-100" };
const MISSION = { agentId: "nouva", gatewayId: MISSION_GATEWAY_ID, chatId: "msn_1" };

const cleanup: (() => void)[] = [];
let as: keyof typeof ACCOUNTS = "rina";
beforeEach(() => void (as = "rina"));
afterEach(() => {
  for (const undo of cleanup.splice(0).reverse()) undo();
});

async function house() {
  const dir = tempDir("conversation-name");
  cleanup.push(() => removePath(dir));
  const db = await openAndMigrate(join(dir, "t.db"));
  cleanup.push(() => db.close());
  const sessions = new SessionStore(db);
  const turns = turnStore(db);
  const rooms = new RoomStore(db);
  const roomMessages = new RoomMessageStore(db);
  const chatEvents = new ChatEventStore(db);
  const audited: { action: string; details: unknown }[] = [];
  const ended: string[] = [];
  const said = (where: typeof HERE, senderId: string, prompt: string) => {
    turns.finish(turns.begin({ sessionId: sessionIdFor(where), ...where, senderId, prompt })!, { status: "done", reply: `about ${prompt}` });
    sessions.save(where, [{ role: "user", content: prompt, timestamp: Date.now() }], 1);
  };
  said(HERE, "u2", "resep rendang buat 12 orang");
  said(HIS, "u1", "gaji bulan ini");
  said(ON_TELEGRAM, "814", "jadwal dokter");
  roomMessages.record({ id: "m1", gatewayId: GROUP.gatewayId, chatId: GROUP.chatId, senderId: "814", senderName: "Gading", text: "lampu", at: Date.now() });
  said(GROUP, "814", "lampu");
  rooms.create({ gatewayId: LOCAL, chatId: "room-1", agentIds: ["nouva"], title: "Dapur", createdBy: "rina" });
  said({ agentId: "nouva", gatewayId: LOCAL, chatId: "room-1" }, "u2", "belanja");
  said(MISSION, "u2", "the mission's own");

  const deps = {
    local: { id: LOCAL, platform: "web" },
    ctx: { config: { people: PEOPLE, daemon: {}, gateways: [] }, gateways: new Map() },
    sessions,
    turns,
    rooms,
    roomMessages,
    chatEvents,
    audit: { record: (entry: { action: string; details: unknown }) => void audited.push(entry) },
    registry: { get: () => ({ config: { id: "nouva", enabled: true } }), all: () => [{ config: { id: "nouva" } }], isPaused: () => false },
    pipeline: { chatTypeOf: () => undefined, endConversation: async (where: { sessionId: string }) => (ended.push(where.sessionId), { stopped: 0, turns: 0 }) },
  };
  const app = new Hono<{ Variables: { principal: unknown } }>();
  app.use("*", async (c, next) => {
    c.set("principal", ACCOUNTS[as]);
    await next();
  });
  for (const register of [registerChatRoutes, registerConversationRoutes, registerConversationNameRoutes]) register(app as never, deps as never);
  const ask = async (method: string, path: string, body?: unknown) => {
    const answer = await app.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
  };
  const name = (where: typeof HERE, title: unknown) => ask("PUT", `/sessions/${sessionIdFor(where)}/title`, { title });
  const listed = async (search = "") => ((await ask("GET", `/sessions${search}`)).body.sessions as SessionSummary[]).map((one) => one.title);
  const opened = async (where: typeof HERE) => ((await ask("GET", `/sessions/${sessionIdFor(where)}/turns`)).body as unknown as Transcript).session;
  /** The automatic one, as the pipeline gives it after a first answer. */
  const automatic = (where: typeof HERE, title: string) => sessions.nameOnce(sessionIdFor(where), title, sessions.find(sessionIdFor(where))!.startedAt);
  return { ask, name, listed, opened, automatic, sessions, turns, chatEvents, audited, ended };
}

describe("a name a person gives", () => {
  test("is the one the list, the conversation and a search have, before an automatic one or after it", async () => {
    const h = await house();
    expect(await h.listed("?agent=nouva&q=rendang")).toEqual(["resep rendang buat 12 orang"]);
    expect(await h.name(HERE, "  Masak \n besar  ")).toEqual({ status: 200, body: { title: "Masak besar" } });
    // The first answer's naming ends after it: theirs stays, and the automatic one is kept behind it.
    expect(h.automatic(HERE, "Resep Rendang Porsi Besar")).toBe(true);
    expect((await h.listed("?q=masak%20besar"))).toEqual(["Masak besar"]);
    expect((await h.opened(HERE))?.title).toBe("Masak besar");
    // Found by what it was called before as well, and by what was asked.
    expect(await h.listed("?q=porsi")).toEqual(["Masak besar"]);
    expect(await h.listed("?q=rendang")).toEqual(["Masak besar"]);
  });

  test("emptied, it gives the automatic one back, or the first thing asked where there is none", async () => {
    const h = await house();
    await h.name(HERE, "Masak besar");
    expect((await h.name(HERE, null)).body).toEqual({ title: "resep rendang buat 12 orang" });
    h.automatic(HERE, "Resep Rendang Porsi Besar");
    await h.name(HERE, "Masak besar");
    expect((await h.name(HERE, "   ")).body).toEqual({ title: "Resep Rendang Porsi Besar" });
    expect((await h.opened(HERE))?.title).toBe("Resep Rendang Porsi Besar");
  });

  test("the audit says who named which conversation, and never the name", async () => {
    const h = await house();
    await h.name(HERE, "Masak besar");
    await h.name(HERE, "");
    const id = sessionIdFor(HERE);
    expect(h.audited.map(({ action, details }) => [action, details])).toEqual([
      ["session_renamed", { session: id, name: "given" }],
      ["session_renamed", { session: id, name: "taken away" }],
    ]);
  });

  test("what is no name is refused in words a person reads, and changes nothing", async () => {
    const h = await house();
    await h.name(HERE, "Masak besar");
    for (const [title, plain] of [
      ["x".repeat(101), "That name is too long: 100 characters at most."],
      [7, "Type a name, or leave it empty for the automatic one."],
      [undefined, "Type a name, or leave it empty for the automatic one."],
    ] as const) {
      const refused = await h.name(HERE, title);
      expect([refused.status, refused.body.plain]).toEqual([400, plain]);
    }
    expect((await h.name(HERE, "x".repeat(100))).status).toBe(200);
  });
});

describe("whose to name", () => {
  test("whoever may delete it: their own, and for an admin everyone's, a private chat on Telegram too", async () => {
    const h = await house();
    // Another person's is not there, to name as to delete.
    for (const where of [HIS, ON_TELEGRAM]) {
      expect([(await h.name(where, "Punya Rina")).status, (await h.ask("DELETE", `/sessions/${sessionIdFor(where)}`)).status]).toEqual([404, 404]);
    }
    as = "gading";
    expect(await h.listed("?q=814")).toEqual(["jadwal dokter"]);
    expect((await h.name(ON_TELEGRAM, "Kontrol gigi")).body).toEqual({ title: "Kontrol gigi" });
    expect(await h.listed("?q=814")).toEqual(["Kontrol gigi"]);
    expect((await h.name(HERE, "Dapur Rina")).status).toBe(200);
    expect([(await h.ask("DELETE", `/sessions/${sessionIdFor(HERE)}`)).status, h.ended]).toEqual([200, [sessionIdFor(HERE)]]);
  });

  test("a room, a group and a mission have a name of their own: refused, and no page is told of one to change", async () => {
    const h = await house();
    as = "gading";
    for (const where of [GROUP, { agentId: "nouva", gatewayId: LOCAL, chatId: "room-1" }, MISSION]) {
      const refused = await h.name(where, "Lain");
      expect([where.chatId, refused.status, typeof refused.body.plain]).toEqual([where.chatId, 400, "string"]);
      const session = await h.opened(where);
      expect([where.chatId, session?.title]).toEqual([where.chatId, undefined]);
    }
  });

  test("one whose first turn is still running has no row yet: named, it stays in its person's list and is dated by its first message", async () => {
    const h = await house();
    const fresh = { agentId: "nouva", gatewayId: LOCAL, chatId: "web-new" };
    const turn = h.turns.begin({ sessionId: sessionIdFor(fresh), ...fresh, senderId: "u2", prompt: "tolong riset vendor" })!;
    expect(await h.listed("?q=riset")).toEqual(["tolong riset vendor"]);
    expect((await h.name(fresh, "Vendor katering")).status).toBe(200);
    expect(await h.listed("?q=riset")).toEqual(["Vendor katering"]);
    const asked = Date.now() - 60_000;
    h.turns.finish(turn, { status: "done", reply: "ok" });
    h.sessions.save(fresh, [{ role: "user", content: "tolong riset vendor", timestamp: asked }], 1);
    expect(h.sessions.find(sessionIdFor(fresh))).toMatchObject({ title: "Vendor katering", startedAt: asked, openedBy: "web:u2" });
  });

  test("one with only a chat's notices under its id is named and deleted alike", async () => {
    const h = await house();
    as = "gading";
    h.chatEvents.record({ gatewayId: LOCAL, chatId: "web-notices", audience: "people", kind: "note", text: "A mission ended." } as never);
    const where = { agentId: "nouva", gatewayId: LOCAL, chatId: "web-notices" };
    expect((await h.name(where, "Kabar misi")).body).toEqual({ title: "Kabar misi" });
    expect((await h.ask("DELETE", `/sessions/${sessionIdFor(where)}`)).status).toBe(200);
  });
});
