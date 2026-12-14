/**
 * A mission's effort, beside its model (`MissionModel`): the line under its name says the level it thinks at and
 * whether that level was picked for this mission alone; **Change** opens chips whose first is the way back to what the
 * agent's model takes by itself, and a level pressed is sent at once, the panel staying for the model.
 */

import { afterEach, expect, test } from "bun:test";
import { answer, dom, recordPosts, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
afterEach(() => {
  dom.happyDOM.setViewport({ width: 1024, height: 768 });
});

const ok = (body: unknown) => ({ status: 200, body });
const shown = WIRE["/missions/msn_1"] as { mission: Record<string, unknown> };
const detail = (mission: Record<string, unknown>) => ok({ ...shown, mission: { ...shown.mission, ...mission } });
const CHOICES = ok({ model: { own: "own-model" }, effort: {}, efforts: ["low", "medium", "high", "max"] });

const line = (host: HTMLElement) => host.querySelector("[data-works-on]")?.textContent ?? null;
const change = (host: HTMLElement) => host.querySelector("[data-model-change]") as HTMLButtonElement | null;
const panel = () => dom.document.querySelector('[role="dialog"][aria-label="The model this mission works on"]') as HTMLElement | null;
const chips = () => [...(panel()?.querySelectorAll<HTMLButtonElement>('[data-effort-chips="Effort"] [role="radio"]') ?? [])];
const checked = () => chips().filter((chip) => chip.getAttribute("aria-checked") === "true").map((chip) => chip.textContent?.trim());
const chip = (words: string) => chips().find((one) => one.textContent?.trim() === words)!;

async function opened(host: HTMLElement) {
  await eventually(() => change(host) !== null, 3_000, "Change");
  change(host)!.click();
  await eventually(() => chips().length > 0 && chips().every((one) => !one.disabled), 3_000, "the effort chips");
}

test("the line says the level it works at, and that it was chosen for this mission when it was", async () => {
  answer({ "/missions/msn_1": detail({ worksOn: { model: "strong-model", stronger: true, effort: "high" } }) });
  const seen = { own: null as string | null, picked: null as string | null };
  await renderPage("/missions/msn_1", async (host) => {
    await eventually(() => line(host) !== null, 3_000, "the line");
    seen.own = line(host);
  });
  expect(seen.own).toStartWith("Works on strong-model at high, ");
  expect(seen.own).not.toContain("chosen for this mission");

  answer({ "/missions/msn_1": detail({ worksOn: { model: "strong-model", stronger: true, effort: "max", effortChosen: true } }) });
  await renderPage("/missions/msn_1", async (host) => {
    await eventually(() => line(host) !== null, 3_000, "the line");
    seen.picked = line(host);
  });
  expect(seen.picked).toStartWith("Works on strong-model at max (chosen for this mission), ");
});

test("Change offers the agent's levels with its own first and checked; a level pressed is sent alone and the panel stays", async () => {
  answer({ "/missions/msn_1": detail({ worksOn: { model: "strong-model", stronger: true, effort: "high" } }), "/chat/choices": CHOICES, "/chat/models": ok({ models: [] }) });
  const seen = { words: [] as (string | undefined)[], before: [] as (string | undefined)[], open: false, sent: [] as { path: string; body: unknown }[] };
  await renderPage("/missions/msn_1", async (host) => {
    await opened(host);
    seen.words = chips().map((one) => one.textContent?.trim());
    seen.before = checked();
    const record = recordPosts({ "/missions/msn_1/model": ok({ plain: "Saved." }) });
    chip("low").click();
    await eventually(() => record.posts.length > 0, 2_000, "the pick");
    record.restore();
    seen.sent = record.posts;
    seen.open = panel() !== null;
  });
  expect(seen.words).toEqual(["Its own (high)", "low", "medium", "high", "max"]);
  expect(seen.before).toEqual(["Its own (high)"]);
  expect(seen.sent).toEqual([{ path: "/missions/msn_1/model", body: { effort: "low" } }]);
  expect(seen.open).toBe(true);
});

test("a level chosen for this mission is the one checked, and Its own sends null", async () => {
  answer({ "/missions/msn_1": detail({ worksOn: { model: "strong-model", stronger: true, effort: "max", effortChosen: true, ownEffort: "high" } }), "/chat/choices": CHOICES, "/chat/models": ok({ models: [] }) });
  const seen = { before: [] as (string | undefined)[], first: "", sent: [] as { path: string; body: unknown }[] };
  await renderPage("/missions/msn_1", async (host) => {
    await opened(host);
    seen.before = checked();
    seen.first = chips()[0]!.textContent?.trim() ?? "";
    const record = recordPosts({ "/missions/msn_1/model": ok({ plain: "Saved." }) });
    chip("Its own (high)").click();
    await eventually(() => record.posts.length > 0, 2_000, "the way back");
    record.restore();
    seen.sent = record.posts;
  });
  expect(seen.before).toEqual(["max"]);
  expect(seen.first).toBe("Its own (high)");
  expect(seen.sent).toEqual([{ path: "/missions/msn_1/model", body: { effort: null } }]);
});
