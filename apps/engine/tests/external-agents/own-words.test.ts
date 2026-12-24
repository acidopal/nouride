/**
 * What a coding CLI says by itself, between turns (0.8.6): kept by session, its chat woken once a stretch, and followed
 * by the turn woken for it until the CLI has been quiet with no step open.
 */

import { describe, expect, test } from "bun:test";
import type { SessionUpdate } from "@nouride/acp";
import { OwnWords, ownKey, type OwnChat } from "@/modules/external-agents/own-words.ts";
import { UpdateReader } from "@/modules/external-agents/updates.ts";
import { eventually, sleep } from "../wait.ts";

const chat: OwnChat = { agentId: "nix", gatewayId: "telegram:nix", chatId: "555" };
const words = (text: string): SessionUpdate => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const step = (id: string, status: "in_progress" | "completed"): SessionUpdate =>
  status === "in_progress" ? { sessionUpdate: "tool_call", toolCallId: id, title: "npm test", kind: "execute", status } : { sessionUpdate: "tool_call_update", toolCallId: id, status };
const reader = () => new UpdateReader({ text: () => {}, activity: () => {}, preamble: async () => false, plan: () => {} });

describe("what a CLI says by itself", () => {
  test("wakes its chat once a stretch, keeps it all in order, and a stretch after it is taken wakes again", () => {
    const woken: OwnChat[] = [];
    const own = new OwnWords((to) => void woken.push(to));
    own.answers("s1", chat);
    // What it sends that says nothing — its context's size, its commands — starts nothing.
    own.heard("s1", { sessionUpdate: "usage_update", used: 1, size: 10 });
    expect(woken).toEqual([]);
    own.heard("s1", step("t1", "in_progress"));
    own.heard("s1", step("t1", "completed"));
    own.heard("s1", words("Tests pass."));
    expect(woken).toEqual([chat]);
    expect(own.take("s1")).toEqual([step("t1", "in_progress"), step("t1", "completed"), words("Tests pass.")]);
    expect(own.take("s1")).toEqual([]);
    own.heard("s1", words("And the build."));
    expect(woken).toEqual([chat, chat]);
  });

  test("a session answering no chat of its agent's keeps its words, and wakes nothing", () => {
    const woken: OwnChat[] = [];
    const own = new OwnWords((to) => void woken.push(to));
    own.answers("s1", chat);
    own.answers("s1", null);
    own.heard("s1", words("Done."));
    expect(woken).toEqual([]);
    expect(own.take("s1")).toEqual([words("Done.")]);
  });

  test("is followed while a step is open, however quiet, past a silent step's limit while it says something, and to the end of the quiet after it", async () => {
    const own = new OwnWords(() => {}, 40, 120);
    own.answers("s1", chat);
    own.heard("s1", step("t1", "in_progress"));
    const read = reader();
    let ended = false;
    const following = own.follow("s1", read, { gone: () => false }).then(() => void (ended = true));
    // That it did not end is said only by waiting: past its quiet spells and a silent step's limit, the step still open
    // and still saying something.
    for (let i = 0; i < 4; i++) {
      await sleep(60);
      own.heard("s1", { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress" });
    }
    expect(ended).toBe(false);
    own.heard("s1", step("t1", "completed"));
    own.heard("s1", words("All green."));
    await following;
    expect(read.text).toBe("All green.");
    expect(read.steps).toEqual([{ name: "execute", ok: true }]);
  });

  test("stops waiting for a step the CLI never ends, says it did not fail, and the CLI's next words wake the chat again", async () => {
    // Live: Nix's step stayed open for an hour, its CLI kept up by a mission, and the chat showed it typing.
    const woken: OwnChat[] = [];
    const own = new OwnWords((to) => void woken.push(to), 20, 120);
    own.answers("s1", chat);
    own.heard("s1", words("Watching the build."));
    own.heard("s1", step("t1", "in_progress"));
    const read = reader();
    const started = Date.now();
    await own.follow("s1", read, { gone: () => false });
    expect(Date.now() - started).toBeGreaterThanOrEqual(120);
    read.end();
    expect(read.steps).toEqual([]);
    expect(read.text).toBe("Watching the build.");
    own.heard("s1", words("Build done."));
    expect(woken).toEqual([chat, chat]);
  });

  test("is all said once the CLI has been quiet since its last word with no step open, or with one silent as long as a turn waits for it", async () => {
    const own = new OwnWords(() => {}, 100);
    expect(own.saidAll("s1")).toBe(false);
    for (const session of ["reads", "goes on", "done"]) own.heard(session, words("The download has ended."));
    own.heard("reads", step("t1", "in_progress"));
    own.heard("done", words("All green."));
    expect(own.saidAll("done")).toBe(false);
    await eventually(() => own.saidAll("done"));
    // As long quiet as that one: only its step is open.
    expect(own.saidAll("reads")).toBe(false);
    own.heard("goes on", words("Reading its log."));
    expect(own.saidAll("goes on")).toBe(false);
    const silent = new OwnWords(() => {}, 10, 100);
    silent.heard("s1", step("t1", "in_progress"));
    await eventually(() => silent.saidAll("s1"));
  });

  test("ends at once on a stop, or once the CLI is gone, and is nothing where nothing was kept", async () => {
    const own = new OwnWords(() => {}, 40);
    own.answers("s1", chat);
    own.heard("s1", step("t1", "in_progress"));
    const stop = new AbortController();
    const stopped = own.follow("s1", reader(), { signal: stop.signal, gone: () => false });
    stop.abort();
    await stopped;
    own.heard("s1", step("t2", "in_progress"));
    let gone = false;
    const leaving = own.follow("s1", reader(), { gone: () => gone });
    gone = true;
    await leaving;
    // Nothing kept, nothing waited for: it has answered before the loop turns once, which no timer has, however
    // short. Not measured by the clock, where a machine that paused for thirty milliseconds read as a wait.
    const nothing = own.follow("s1", reader(), { gone: () => false }).then(() => "at once");
    expect(await Promise.race([nothing, new Promise((resolve) => setImmediate(() => resolve("waited")))])).toBe("at once");
  });

  test("an agent's CLI is waited for while a chat of that agent's is yet to read what it said, and for no other agent's", () => {
    const own = new OwnWords(() => {});
    const [mine, other] = [ownKey("coder", "s1"), ownKey("coder2", "s1")];
    own.answers(mine, { ...chat, agentId: "coder" });
    own.answers(other, { ...chat, agentId: "coder2" });
    own.heard(other, words("Done."));
    expect([own.waits("coder"), own.waits("coder2")]).toEqual([false, true]);
    own.heard(mine, words("Done."));
    own.take(other);
    expect([own.waits("coder"), own.waits("coder2")]).toEqual([true, false]);
    own.forget(mine);
    // A session that answers no chat wakes none: its words are kept for its next prompt, and no turn is waited for.
    own.answers(mine, null);
    own.heard(mine, words("Again."));
    expect([own.unread(mine), own.waits("coder")]).toEqual([true, false]);
    expect([own.keeps("coder"), own.keeps("coder2")]).toEqual([true, false]);
  });

  test("a session let go takes what it kept with it", () => {
    const woken: OwnChat[] = [];
    const own = new OwnWords((to) => void woken.push(to));
    own.answers("s1", chat);
    own.heard("s1", words("Done."));
    own.forget("s1");
    expect(own.take("s1")).toEqual([]);
    own.heard("s1", words("Again."));
    expect(woken).toHaveLength(1);
  });
});
