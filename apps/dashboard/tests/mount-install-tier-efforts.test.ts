/**
 * The efforts of the install's model tiers, in the dialog on the Models page: under each of the three models, chips
 * whose first is the way back (the model's own, or the same as Effort), the one set checked, and a save that posts only
 * what changed. A viewer sees the levels and cannot press them.
 */

import { expect, test } from "bun:test";
import { answer, dom, enabled, press, recordPosts, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const view = WIRE["/llm/tiers"] as { defaults: Record<string, unknown> } & Record<string, unknown>;
const TIERS = ok({ ...view, defaults: { provider: "test", model: "test-model", smallModel: "", highModel: "", effort: "medium", smallEffort: "", highEffort: "" } });
const me = WIRE["/auth/me"] as { user: Record<string, unknown> } & Record<string, unknown>;

const dialog = () => dom.document.body.querySelector('[role="dialog"][aria-label="Model tiers"]') as unknown as HTMLElement | null;
const chips = (label: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>(`[data-install-tiers] [data-effort-chips="${label}"] [role="radio"]`) ?? [])];
const checked = (label: string) => chips(label).filter((one) => one.getAttribute("aria-checked") === "true").map((one) => one.textContent?.trim());
const chip = (label: string, words: string) => chips(label).find((one) => one.textContent?.trim() === words)!;

async function opened(host: HTMLElement) {
  await eventually(() => [...host.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Model tiers"), 2_000, "the button");
  press(host, "Model tiers");
  await eventually(() => chips("Stronger model's effort").length > 0, 2_000, "the efforts");
}

test("the install's effort is the one checked under Effort, and each tier follows it until one is picked", async () => {
  answer({ "/llm/tiers": TIERS });
  const seen = { effort: [] as (string | undefined)[], small: [] as (string | undefined)[], high: [] as (string | undefined)[], first: [] as (string | undefined)[] };
  await renderPage("/models", async (host) => {
    await opened(host);
    seen.effort = checked("Effort");
    seen.small = checked("Lighter model's effort");
    seen.high = checked("Stronger model's effort");
    seen.first = [chips("Effort")[0]?.textContent?.trim(), chips("Lighter model's effort")[0]?.textContent?.trim()];
  });
  expect(seen.effort).toEqual(["medium"]);
  expect(seen.small).toEqual(["Same as Effort"]);
  expect(seen.high).toEqual(["Same as Effort"]);
  expect(seen.first).toEqual(["The model's own", "Same as Effort"]);
});

test("a level pressed under the stronger model is saved alone", async () => {
  answer({ "/llm/tiers": TIERS });
  let sent: { path: string; body: unknown }[] = [];
  await renderPage("/models", async (host) => {
    await opened(host);
    const record = recordPosts({ "/llm/tiers": ok({ ok: true }) });
    chip("Stronger model's effort", "xhigh").click();
    await enabled(dialog()!, "Save");
    press(dialog()!, "Save");
    await eventually(() => record.posts.length > 0, 2_000, "the save");
    record.restore();
    sent = record.posts;
  });
  expect(sent).toEqual([{ path: "/llm/tiers", body: { highEffort: "xhigh" } }]);
});

test("the first chip under Effort takes the install's effort away, sent as empty", async () => {
  answer({ "/llm/tiers": TIERS });
  let sent: { path: string; body: unknown }[] = [];
  await renderPage("/models", async (host) => {
    await opened(host);
    const record = recordPosts({ "/llm/tiers": ok({ ok: true }) });
    chip("Effort", "The model's own").click();
    await enabled(dialog()!, "Save");
    press(dialog()!, "Save");
    await eventually(() => record.posts.length > 0, 2_000, "the save");
    record.restore();
    sent = record.posts;
  });
  expect(sent).toEqual([{ path: "/llm/tiers", body: { effort: "" } }]);
});

test("a viewer sees the levels and every chip is disabled", async () => {
  answer({ "/llm/tiers": TIERS, "/auth/me": ok({ ...me, role: "viewer", user: { ...me.user, role: "viewer" } }) });
  const seen = { count: 0, disabled: false, checked: [] as (string | undefined)[] };
  await renderPage("/models", async (host) => {
    await opened(host);
    const all = ["Effort", "Lighter model's effort", "Stronger model's effort"].flatMap((label) => chips(label));
    seen.count = all.length;
    seen.disabled = all.every((one) => one.disabled);
    seen.checked = checked("Effort");
  });
  expect(seen.count).toBeGreaterThan(0);
  expect(seen.disabled).toBe(true);
  expect(seen.checked).toEqual(["medium"]);
});
