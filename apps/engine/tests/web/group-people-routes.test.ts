/**
 * `/groups/people` over HTTP: whether a group's agent is told when a person joins or leaves it, as the Groups page
 * reads and sets it. Said with a room only where its platform says who comes and goes, set by an admin, audited, and
 * refused for a room that has no such thing to switch.
 */

import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { registerGroupRoutes } from "@/modules/web/control/routes/groups.ts";

const WHATSAPP = { gatewayId: "whatsapp:nouva", chatId: "120363000000000001@g.us" };
const TELEGRAM = { gatewayId: "telegram:main", chatId: "-100" };

function app(role: "admin" | "operator" | "viewer", keeps = true) {
  const told = new Set<string>();
  const audited: { action: string; details: unknown }[] = [];
  const control = new Hono<{ Variables: { principal: unknown } }>();
  control.use("*", async (c, next) => {
    c.set("principal", { kind: "user", actor: role, role, user: { id: `u-${role}`, username: role } });
    await next();
  });
  registerGroupRoutes(control as never, {
    pipeline: {
      knownRooms: () => [
        { ...TELEGRAM, platform: "telegram", name: "Keluarga", dashboard: false, agents: ["nouva"], people: [], lastActive: 1 },
        { ...WHATSAPP, platform: "whatsapp", name: "Kompleks", dashboard: false, agents: ["nouva"], people: [], lastActive: 1 },
      ],
      roomMention: () => null,
      untaggedAnswerer: () => "nouva",
      roomPeopleTold: (platform: string, chatId: string) => (keeps ? told.has(`${platform}:${chatId}`) : null),
      setRoomPeopleTold: (platform: string, chatId: string, on: boolean) => {
        if (!keeps) return false;
        if (on) told.add(`${platform}:${chatId}`);
        else told.delete(`${platform}:${chatId}`);
        return true;
      },
    },
    audit: { record: (row: { action: string; details: unknown }) => void audited.push({ action: row.action, details: row.details }) },
    registry: { enabled: () => [{ config: { id: "nouva" } }] },
    ctx: { config: { people: [] } },
    roomMessages: { spokeIn: () => new Set() },
  } as never);
  const set = (body: unknown) => control.request("/groups/people", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const said = async () => ((await (await control.request("/groups")).json()) as { groups: { name: string; tellsPeople?: boolean }[] }).groups.map((group) => [group.name, group.tellsPeople]);
  return { set, said, told, audited };
}

describe("/groups/people: a group's agent told who joins and leaves", () => {
  test("a WhatsApp group says whether it is, off until set; a room on another platform says nothing of it", async () => {
    const admin = app("admin");
    expect(await admin.said()).toEqual([["Keluarga", undefined], ["Kompleks", false]]);
    const done = await admin.set({ ...WHATSAPP, on: true });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, tellsPeople: true });
    expect(await admin.said()).toEqual([["Keluarga", undefined], ["Kompleks", true]]);
    expect(admin.audited).toEqual([{ action: "room_people_told_set", details: { ...WHATSAPP, on: true } }]);
    expect((await admin.set({ ...WHATSAPP, on: false })).status).toBe(200);
    expect(await admin.said()).toEqual([["Keluarga", undefined], ["Kompleks", false]]);
  });

  test("it is an admin's: anyone else is refused, and nothing is kept", async () => {
    for (const role of ["operator", "viewer"] as const) {
      const other = app(role);
      expect((await other.set({ ...WHATSAPP, on: true })).status, role).toBe(403);
      expect([...other.told], role).toEqual([]);
      expect(other.audited, role).toEqual([]);
    }
  });

  test("a room whose platform does not say who comes is refused in the page's words, as is a room that is gone", async () => {
    const admin = app("admin");
    const refused = await admin.set({ ...TELEGRAM, on: true });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { plain: string }).plain).toBe("This can be switched on for a WhatsApp group only.");
    expect((await admin.set({ gatewayId: "whatsapp:nouva", chatId: "gone@g.us", on: true })).status).toBe(404);
    expect([...admin.told]).toEqual([]);
    expect(admin.audited).toEqual([]);
  });

  test("a body that does not say on or off, or which room, is refused", async () => {
    const admin = app("admin");
    expect((await admin.set({ ...WHATSAPP })).status).toBe(400);
    expect((await admin.set({ ...WHATSAPP, on: "yes" })).status).toBe(400);
    expect((await admin.set({ chatId: WHATSAPP.chatId, on: true })).status).toBe(400);
    expect([...admin.told]).toEqual([]);
  });

  test("a daemon that keeps no such switch says nothing of it and refuses to set one", async () => {
    const bare = app("admin", false);
    expect(await bare.said()).toEqual([["Keluarga", undefined], ["Kompleks", undefined]]);
    expect((await bare.set({ ...WHATSAPP, on: true })).status).toBe(400);
    expect(bare.audited).toEqual([]);
  });
});
