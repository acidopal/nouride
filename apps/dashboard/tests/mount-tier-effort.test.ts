/**
 * Each tier's effort on an agent's Brain tab: under each tier's model, chips whose first is the way back to what is set
 * for every agent, named; a pressed chip is sent as that tier's effort with the one Save, and a level the daemon
 * refuses (one its coding CLI does not offer) is said under the form with the reason the daemon gave.
 */

import { describe, expect, test } from "bun:test";
import { answer, dom, enabled, press, recordPosts, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const status = WIRE["/status"] as { agents: Record<string, unknown>[] } & Record<string, unknown>;
const TIERS = {
  small: { own: null, inherits: "test-model", effort: { own: "low", inherits: "medium", install: "medium" } },
  high: { own: null, inherits: "test-model", effort: { own: null, inherits: "medium", install: "medium" } },
};
const withTiers = () => answer({ "/status": { status: 200, body: { ...status, agents: status.agents.map((agent) => ({ ...agent, tiers: TIERS })) } } });
const LABEL = { small: "Lighter model's effort", high: "Stronger model's effort" };
const chips = (host: HTMLElement, tier: "small" | "high") => [...host.querySelectorAll<HTMLButtonElement>(`[data-effort-chips="${LABEL[tier]}"] button[role=radio]`)];
const checked = (host: HTMLElement, tier: "small" | "high") => chips(host, tier).find((chip) => chip.getAttribute("aria-checked") === "true")?.textContent ?? "";
const pick = (host: HTMLElement, tier: "small" | "high", words: string) => {
  chips(host, tier).find((chip) => chip.textContent === words)!.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event);
};

describe("a tier's effort on an agent's Brain tab", () => {
  test("each tier shows its own level or the first chip with what it follows, and a pick is sent as that tier's effort", async () => {
    withTiers();
    const seen = { small: "", high: "", inherit: "" };
    let sent: { path: string; body: unknown }[] = [];
    await renderPage("/agents/nouva/brain", async (host) => {
      await eventually(() => chips(host, "high").length > 0, 3_000, "the efforts");
      seen.small = checked(host, "small");
      seen.high = checked(host, "high");
      seen.inherit = chips(host, "high")[0]?.textContent ?? "";
      const record = recordPosts({ "/agents/nouva/tiers": { status: 200, body: { ok: true } } });
      pick(host, "high", "xhigh");
      await enabled(host, "Save");
      press(host, "Save");
      await eventually(() => record.posts.length > 0, 2_000, "the save");
      record.restore();
      sent = record.posts;
    });
    expect(seen).toEqual({ small: "low", high: "Default (medium)", inherit: "Default (medium)" });
    // The tier picked, and nothing else: the models and the small tier's effort are left as they are.
    expect(sent).toEqual([{ path: "/agents/nouva/tiers", body: { highEffort: "xhigh" } }]);
  });

  test("The first chip takes the tier's own away; a refused level is said with the daemon's reason", async () => {
    withTiers();
    let sent: unknown[] = [];
    let said = "";
    await renderPage("/agents/nouva/brain", async (host) => {
      await eventually(() => chips(host, "high").length > 0, 3_000, "the efforts");
      const record = recordPosts({ "/agents/nouva/tiers": { status: 400, body: { error: "highEffort: its CLI does not offer `max`", plain: "max is not offered for the model it is on: it offers low, medium, high, xhigh." } } });
      pick(host, "small", "Default (medium)");
      pick(host, "high", "max");
      await enabled(host, "Save");
      press(host, "Save");
      await eventually(() => host.textContent?.includes("max is not offered") === true, 2_000, "the reason");
      said = host.textContent ?? "";
      record.restore();
      sent = record.posts.map((post) => post.body);
    });
    expect(sent).toEqual([{ smallEffort: null, highEffort: "max" }]);
    expect(said).toContain("max is not offered for the model it is on: it offers low, medium, high, xhigh.");
  });
});
