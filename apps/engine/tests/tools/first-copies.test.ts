/**
 * A first copy of a sign-in that waits for a browser to close (`setup/first-copies.ts`): of a browser signed in to two
 * sites, whichever is looked at first, asked for again meanwhile, and over a restart. It goes over what its question
 * said goes and over nothing else, and one never made leaves its agent what it had.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { buildAgentCopies } from "@/boot/agent-copies.ts";
import type { AgentCopies } from "@/modules/setup/agent-copies.ts";
import { PROFILE, signInBench, X } from "../sign-in-bench.ts";

const MAIL = { site: "mail.example", account: "team@mail.example" };
const BANK = { site: "bank.example", account: "anna" };
const OWN = [`bank.example ${PROFILE}`, `x.com ${PROFILE}`];
const GIVEN = [`mail.example ${PROFILE}`, `x.com ${PROFILE}`];
const ASKED = "Nestor is signed in to bank.example (anna) in the browser it replaces: that goes too.";

let bench: ReturnType<typeof signInBench>;
let copies: AgentCopies;

/** Nouva's browser is signed in to two sites; Nestor's own, of the same name and open, to one of them and to another. */
beforeEach(async () => {
  bench = signInBench();
  copies = bench.start();
  bench.signedIn("nouva", "nouva's");
  await copies.keep("nouva", X, PROFILE);
  await copies.keep("nouva", MAIL, PROFILE);
  bench.signedIn("nestor", "nestor's");
  await copies.keep("nestor", X, PROFILE);
  await copies.keep("nestor", BANK, PROFILE);
  bench.opens("nestor");
});
afterEach(() => bench.dispose());

/** The day Nestor's own sign-in to a site is written down with. */
const day = (site: string) => bench.store.all().find((row) => row.agentId === "nestor" && row.site === site)?.signedInAt;

const waits = async () => {
  const { question, came } = await bench.copied(copies, "nestor", X, "nouva");
  expect(question).toEndWith(ASKED);
  expect(came).toEqual([{ agentId: "nestor", place: PROFILE, state: "waiting", on: "nestor" }]);
  expect(bench.listed("nestor")).toEqual([`mail.example ${PROFILE} (waits)`, `x.com ${PROFILE} (waits)`]);
};

test("whichever of its sign-ins is looked at first, the browser goes where its question said, and beside it nothing is left", async () => {
  for (const { site } of [MAIL, X]) {
    await waits();
    bench.closes();
    await copies.signIns("nestor", site);
    expect({ site, has: bench.has("nestor"), beside: bench.has("nestor", `${PROFILE}-2`), listed: bench.listed("nestor") }).toEqual({ site, has: "nouva's", beside: null, listed: GIVEN });
    // As it was, for the other one.
    await copies.remove({ agentId: "nestor", ...X, actor: "gading" });
    bench.signedIn("nestor", "nestor's");
    await copies.keep("nestor", X, PROFILE);
    await copies.keep("nestor", BANK, PROFILE);
    bench.opens("nestor");
  }
});

test("written down by the agent itself meanwhile, one that waits or another, its browser stays with all that is in it", async () => {
  for (const [thing, listed] of [[MAIL, [`bank.example ${PROFILE}`, `mail.example ${PROFILE}`, `x.com ${PROFILE}`]], [BANK, OWN]] as const) {
    if (thing === BANK) bench.store.forget({ agentId: "nestor", ...MAIL, place: PROFILE });
    bench.opens("nestor");
    await waits();
    bench.closes();
    await copies.keep("nestor", thing, PROFILE);
    const kept = day(thing.site);
    await copies.lookAgain();
    expect([bench.has("nestor"), bench.listed("nestor")]).toEqual(["nestor's", [...listed]]);
    // With its new day, by which those that share it are given it: what it had there before does not take its place.
    expect({ site: thing.site, day: day(thing.site) }).toEqual({ site: thing.site, day: kept });
  }
});

test("with one more browser of its own signed in there, the question speaks of the one the copy goes to", async () => {
  const SECOND = "browser/profiles/second";
  bench.closes();
  bench.signedIn("nestor", "a second", SECOND);
  await copies.keep("nestor", X, SECOND);
  const first = await bench.copied(copies, "nestor", X, "nouva");
  expect(first.question).toContain("is replaced");
  expect(first.came).toMatchObject([{ place: SECOND, state: "given" }]);
  // Asked again, since Nouva's is signed in to one more site: what is there is that copy, only brought up to date.
  await copies.keep("nouva", { site: "forum.example", account: "nouva" }, PROFILE);
  const next = await bench.copied(copies, "nestor", X, "nouva");
  expect(next.question).toContain("forum.example");
  expect(next.question).not.toContain("is replaced");
});

test("after a restart it is made where its question said", async () => {
  await waits();
  const next = bench.start();
  clearInterval(next.start());
  bench.closes();
  await next.lookAgain();
  expect([bench.has("nestor"), bench.has("nestor", `${PROFILE}-2`)]).toEqual(["nouva's", null]);
  expect(bench.listed("nestor")).toEqual(GIVEN);
});

test("never made, its agent has what it had, after a restart too, and that can be taken away", async () => {
  await waits();
  const next = bench.start();
  clearInterval(next.start());
  rmSync(bench.at("nouva", PROFILE), { recursive: true });
  bench.closes();
  await next.lookAgain();
  expect(bench.has("nestor")).toBe("nestor's");
  expect(bench.listed("nestor")).toEqual(OWN);
  expect(await next.remove({ agentId: "nestor", ...X, actor: "gading" })).toEqual({ ok: true });
  expect([bench.has("nestor"), bench.listed("nestor")]).toEqual([null, []]);
});

/** A new copy, allowed where nothing is, and what its agent signs in to there before it is made: that stays, whatever an earlier question said. */
const isNew = async (by: AgentCopies) => {
  expect(bench.has("nestor")).toBeNull();
  bench.opens("nouva");
  expect((await bench.copied(by, "nestor", X, "nouva")).came).toMatchObject([{ state: "waiting" }]);
  bench.signedIn("nestor", "made since");
  bench.closes();
  await by.lookAgain();
  expect([bench.has("nestor"), bench.has("nestor", `${PROFILE}-2`)]).toEqual(["made since", "nouva's"]);
};
const gone = (agent: string, profile = PROFILE) => rmSync(bench.at(agent, profile), { recursive: true });

test("one over is over: not made, made and deleted by its agent since, or taken away, the next is a question of its own", async () => {
  await waits();
  gone("nouva");
  bench.closes();
  await copies.lookAgain();
  expect(bench.listed("nestor")).toEqual(OWN);
  // Its agent deleted what it had there, and nobody took it away: in this process and in the one after it.
  gone("nestor");
  for (const row of bench.store.all()) if (row.agentId === "nestor") bench.store.forget(row);
  bench.signedIn("nouva", "nouva's");
  await isNew(bench.start());
  gone("nestor");
  gone("nestor", `${PROFILE}-2`);
  for (const row of bench.store.all()) if (row.agentId === "nestor") bench.store.forget(row);
  await isNew(copies);
});

test("so is one that was made, and one taken away while it waited", async () => {
  await waits();
  bench.closes();
  await copies.lookAgain();
  expect(bench.has("nestor")).toBe("nouva's");
  gone("nestor");
  for (const row of bench.store.all()) if (row.agentId === "nestor") bench.store.forget(row);
  await isNew(copies);
  expect(await copies.remove({ agentId: "nestor", ...X, actor: "gading" })).toEqual({ ok: true });
  bench.signedIn("nestor", "nestor's");
  await copies.keep("nestor", X, PROFILE);
  await copies.keep("nestor", BANK, PROFILE);
  bench.opens("nestor");
  await waits();
  bench.closes();
  expect(await copies.remove({ agentId: "nestor", ...X, actor: "gading" })).toEqual({ ok: true });
  await isNew(copies);
});

test("the daemon as it is built keeps what it knows of one", async () => {
  await waits();
  const { agentCopies } = buildAgentCopies({ ...bench.built(), approvals: { deniedReasons: () => [], get: () => null }, ctx: { backgroundTimers: { push: (timer: Timer) => void clearInterval(timer) } } as never });
  bench.closes();
  await agentCopies.lookAgain();
  expect([bench.has("nestor"), bench.has("nestor", `${PROFILE}-2`)]).toEqual(["nouva's", null]);
});

test("asked for again while it waits, with nobody asked: what the first yes took out still comes back", async () => {
  await waits();
  expect(await bench.copied(copies, "nestor", X, "nouva")).toMatchObject({ question: null, came: [{ state: "waiting" }] });
  rmSync(bench.at("nouva", PROFILE), { recursive: true });
  bench.closes();
  await copies.lookAgain();
  expect(bench.has("nestor")).toBe("nestor's");
  expect(bench.listed("nestor")).toEqual(OWN);
});

test("and what came there since the question, which nobody was told goes, stays: the copy is made beside it", async () => {
  bench.opens("nouva");
  expect((await bench.copied(copies, "nash", X, "nouva")).came).toMatchObject([{ state: "waiting" }]);
  bench.signedIn("nash", "made since");
  expect(await bench.copied(copies, "nash", X, "nouva")).toMatchObject({ question: null, came: [{ state: "waiting" }] });
  bench.closes();
  await copies.lookAgain();
  expect([bench.has("nash"), bench.has("nash", `${PROFILE}-2`)]).toEqual(["made since", "nouva's"]);
});
