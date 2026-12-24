/**
 * A sign-in others share, made again on a window its agent opened and written down nowhere (`setup/sign-in-windows.ts`):
 * the agent is told, once, by the mark the window left in the profile, and the others have the new one after its word.
 * Over the real store and real files; the browsers open on the machine are stood in for.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync } from "node:fs";
import type { AgentCopies } from "@/modules/setup/agent-copies.ts";
import { WINDOW_OPENED } from "@/modules/setup/sign-in-windows.ts";
import { PROFILE, signInBench, X } from "../sign-in-bench.ts";

const MARK = `${PROFILE}/${WINDOW_OPENED}`;

let bench: ReturnType<typeof signInBench>;
let copies: AgentCopies;
/** What an agent is told once its turn is over. */
const told = async (agent: string) => await copies.windows.left(agent);

/** Nouva's sign-in, which Nestor and Nexa have by a yes; Nash has one of its own. */
beforeEach(() => {
  bench = signInBench();
  copies = bench.start();
  for (const [agentId, circle] of [["nouva", 1], ["nestor", 1], ["nexa", 1], ["nash", 0]] as const) {
    bench.signedIn(agentId, "auth=ended");
    bench.store.save({ agentId, ...X, place: PROFILE, signedInAt: 1_000, circle, givenBy: circle > 0 && agentId !== "nouva" ? "nouva" : null });
  }
});
afterEach(() => bench.dispose());

test("its agent is told once who is left with the one that ended, and its word gives them the new one", async () => {
  bench.signedIn("nestor", "auth=new");
  bench.put("nestor", MARK);
  const words = (await told("nestor"))!;
  expect(words).toStartWith("[System event: not a message from a person. Nobody is waiting on a reply.]\nThe window a person signs in on was closed, and that sign-in has not been written down since:\n");
  expect(words).toContain(`\n- ${PROFILE}, your sign-in to x.com as @nouride_ai. Nexa and Nouva have it too, by a yes a person gave that covers each new one. Until you write the new one down, they have the one that ended.\n`);
  expect(words).toContain("call `agent_copy` now: the action `keep_sign_in`, the `site`, the `account` as that page shows it, and that `path`. Nobody is asked, and that call is what gives them the new one.");
  expect(words).toEndWith('reply with only "." (it is not sent).');
  // Nothing went anywhere by itself: whose account the page shows, only the agent has seen.
  expect([bench.has("nouva"), bench.has("nexa")]).toEqual(["auth=ended", "auth=ended"]);
  expect(await told("nestor")).toBeNull();
  const kept = await copies.keep("nestor", X, PROFILE);
  expect("others" in kept && kept.others.map((one) => one.state)).toEqual(["given", "given"]);
  expect([bench.has("nouva"), bench.has("nexa"), bench.has("nash")]).toEqual(["auth=new", "auth=new", "auth=ended"]);
});

test("not while the person is still at the window, and then once it is closed", async () => {
  bench.put("nouva", MARK);
  bench.opens("nouva");
  expect(await told("nouva")).toBeNull();
  bench.closes();
  expect(await told("nouva")).toContain("Nestor and Nexa have it too");
});

test("an agent that wrote it down itself is told nothing: its mark went with that", async () => {
  bench.signedIn("nouva", "auth=new");
  bench.put("nouva", MARK);
  await copies.keep("nouva", X, PROFILE);
  expect(existsSync(bench.at("nouva", MARK))).toBe(false);
  expect(await told("nouva")).toBeNull();
});

test("nor one whose sign-in nobody else has, whose window nobody opened, or whose sign-in is a saved login", async () => {
  bench.put("nash", MARK);
  expect([await told("nash"), await told("nouva"), await told("nobody")]).toEqual([null, null, null]);
  expect(existsSync(bench.at("nash", MARK))).toBe(true);
  for (const agentId of ["nouva", "nestor"]) bench.store.save({ agentId, site: "shop.example", account: "anna", place: "browser/state/shop.json", signedInAt: 1_000, circle: 2, givenBy: null });
  bench.put("nouva", `browser/state/shop.json/${WINDOW_OPENED}`);
  expect(await told("nouva")).toBeNull();
  // One it was allowed and has not got yet is nothing of its own to write down.
  bench.store.save({ agentId: "nash", site: "shop.example", account: "anna", place: "browser/profiles/shop", signedInAt: 0, circle: 2, givenBy: "nouva" });
  bench.put("nash", `browser/profiles/shop/${WINDOW_OPENED}`);
  expect(await told("nash")).toBeNull();
});

test("several at once are one message, a line each", async () => {
  for (const agentId of ["nouva", "nash"]) bench.store.save({ agentId, site: "shop.example", account: "anna", place: "browser/profiles/shop", signedInAt: 1_000, circle: 2, givenBy: null });
  bench.put("nouva", MARK);
  bench.put("nouva", `browser/profiles/shop/${WINDOW_OPENED}`);
  const words = (await told("nouva"))!;
  expect(words).toContain("Windows a person signs in on were closed, and those sign-ins have not been written down since:\n");
  expect(words).toContain("\n- browser/profiles/shop, your sign-in to shop.example as anna. Nash has it too, by a yes a person gave");
  expect(words.split("\n- ")).toHaveLength(3);
  expect(await told("nouva")).toBeNull();
});

test.skipIf(process.getuid?.() === 0)("a mark that cannot be taken away is not said after every turn", async () => {
  bench.put("nouva", MARK);
  chmodSync(bench.at("nouva", PROFILE), 0o500);
  try {
    expect([await told("nouva"), await told("nouva")]).toEqual([null, null]);
  } finally {
    chmodSync(bench.at("nouva", PROFILE), 0o700);
  }
});
