/**
 * People joining and leaving a group, told to its agent (`group-people.ts`): one line in the group's conversation,
 * which starts a turn of the agent that answers there, and only in a group that asked to be told. Driven through the
 * real pipeline from the event a WhatsApp connection raises, since "no turn where the switch is off" is a property of
 * the whole path and not of one function.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { GatewayEvent, GatewayInstanceConfig } from "@nouride/shared";
import { groupsToldPeopleState } from "@/commons/daemon-state.ts";
import { DaemonStateStore } from "@/commons/daemon-state.store.ts";
import { groupPeopleLine, RoomPeople } from "@/modules/pipeline/group-people.ts";
import { FakeGateway } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";
import { eventually } from "../wait.ts";

const benches: Bench[] = [];
afterEach(() => {
  for (const bench of benches.splice(0)) bench.dispose();
});

const GROUP = "120363000000000001@g.us";
const JOINED: GatewayEvent = { type: "group_people", gatewayId: "whatsapp:nouva", chatId: GROUP, action: "joined", people: [{ name: "Dhani", tag: "@628222000222" }] };

/** A WhatsApp number of the agent's, in a group, and the model's one answer to whatever starts a turn there. */
async function group(answer = "Welcome, Dhani!") {
  const gateway = new FakeGateway("whatsapp:nouva", "whatsapp");
  const bench = await pipelineBench({
    turns: [{ text: answer }],
    gateway,
    configure: (config) => {
      config.gateways.push({ id: "whatsapp:nouva", platform: "whatsapp", name: "nouva", enabled: true, tokenSecret: "unused", agent: "nouva" } as unknown as GatewayInstanceConfig);
    },
    deps: (made) => ({ roomPeople: new RoomPeople(groupsToldPeopleState(new DaemonStateStore(made.db))) }),
  });
  benches.push(bench);
  bench.pipeline.attach();
  /** What the model was sent as the person's side of each request: the line, where a turn started. */
  const asked = () => bench.requests.map((request) => JSON.stringify(request.messages.filter((message: { role: string }) => message.role === "user")));
  /** The turns the daemon started in the group have ended, each with what it sent. */
  const settled = async (turns: number) => {
    await bench.pipeline.idle();
    await eventually(() => bench.turns.forChat("whatsapp:nouva", GROUP).filter((turn) => turn.status !== "running").length === turns, 4_000, `${turns} turn(s) in the group`);
  };
  return { bench, gateway, asked, settled };
}

describe("people joining and leaving a group", () => {
  test("in a group that asked, a join is one line there that starts its agent's turn, and its welcome goes to the group", async () => {
    const { bench, gateway, asked, settled } = await group();
    expect(bench.pipeline.setRoomPeopleTold("whatsapp", GROUP, true)).toBe(true);

    gateway.emit(JOINED);
    await settled(1);

    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toContain("[Dhani (@628222000222) joined the group]");
    // The line says what is wanted: a model given the bare line reported the join and said there was nothing to do.
    expect(asked()[0]).toContain("Welcome them here in one short message");
    expect(gateway.sent.map((message) => [message.chatId, message.text])).toEqual([[GROUP, "Welcome, Dhani!"]]);
  });

  test("a group that did not ask is told nothing: no turn, and nothing said there", async () => {
    const { bench, gateway, asked } = await group();
    // Another group asked; this one never did.
    bench.pipeline.setRoomPeopleTold("whatsapp", "another@g.us", true);

    gateway.emit(JOINED);
    await bench.pipeline.idle();

    expect(asked()).toEqual([]);
    expect(gateway.sent).toEqual([]);
  });

  test("switched off again, the next change starts nothing", async () => {
    const { bench, gateway, asked } = await group();
    bench.pipeline.setRoomPeopleTold("whatsapp", GROUP, true);
    bench.pipeline.setRoomPeopleTold("whatsapp", GROUP, false);
    expect(bench.pipeline.roomPeopleTold("whatsapp", GROUP)).toBe(false);

    gateway.emit({ ...JOINED, action: "left" });
    await bench.pipeline.idle();

    expect(asked()).toEqual([]);
  });

  test("an agent with nothing to say to it says nothing: the group reads no line of the daemon's", async () => {
    const { bench, gateway, asked, settled } = await group(".");
    bench.pipeline.setRoomPeopleTold("whatsapp", GROUP, true);

    gateway.emit({ ...JOINED, action: "left" });
    await settled(1);

    expect(asked()[0]).toContain("[Dhani (@628222000222) left the group]");
    expect(asked()[0]).toContain("Nothing needs saying: answer with only");
    expect(gateway.sent).toEqual([]);
  });

  test("the switch outlives the process: it is kept with the daemon's own state", async () => {
    const { bench } = await group();
    bench.pipeline.setRoomPeopleTold("whatsapp", GROUP, true);
    const next = new RoomPeople(groupsToldPeopleState(new DaemonStateStore(bench.db)));
    expect(next.tells("whatsapp", GROUP)).toBe(true);
    expect(next.tells("telegram", GROUP)).toBe(false);
    next.set("whatsapp", GROUP, false);
    expect(new RoomPeople(groupsToldPeopleState(new DaemonStateStore(bench.db))).tells("whatsapp", GROUP)).toBe(false);
  });
});

describe("the line", () => {
  const line = (people: { name?: string; tag?: string }[], action: "joined" | "left" = "joined") => groupPeopleLine({ action, people });

  test("names each person by the name their platform gave and the tag a welcome addresses them by", () => {
    expect(line([{ name: "Dhani", tag: "@628222000222" }])).toBe("[Dhani (@628222000222) joined the group]");
    expect(line([{ name: "Dhani" }], "left")).toBe("[Dhani left the group]");
    // WhatsApp names few of the people it adds: the tag alone still addresses them.
    expect(line([{ tag: "@4455@lid" }])).toBe("[@4455@lid joined the group]");
    expect(line([{}])).toBe("[Someone joined the group]");
  });

  test("several in one change are one line, and past ten the rest are counted", () => {
    expect(line([{ name: "Dhani" }, { name: "Rina" }])).toBe("[Dhani and Rina joined the group]");
    expect(line([{ name: "Dhani" }, { name: "Rina" }, { name: "Sari" }], "left")).toBe("[Dhani, Rina and Sari left the group]");
    const many = Array.from({ length: 14 }, (_, n) => ({ name: `P${n + 1}` }));
    expect(line(many)).toBe("[P1, P2, P3, P4, P5, P6, P7, P8, P9, P10 and 4 more joined the group]");
  });
});
