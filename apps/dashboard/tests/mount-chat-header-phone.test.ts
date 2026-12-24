/**
 * A conversation's bar on a phone (`AgentHeader`, `ConversationMore`). With the ring, the artifacts, the model,
 * History, a new chat and More beside the back button and the cat, a phone's 390 px left the agent's name no room, and
 * More stood past the screen's edge. The bar keeps the way back, the agent, its artifacts and More; More's sheet holds
 * the rest, and the ring comes back to the bar once it is high. From a tablet's width the bar is as it was.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { AgentCliLimits, ChatChoices } from "@nouride/wire";
import { answer, dom, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
afterEach(() => dom.happyDOM.setViewport({ width: 1024, height: 768 }));

const ok = (body: unknown) => ({ status: 200, body });
const OWN: ChatChoices = { model: { own: "claude-opus-5-5" }, effort: { own: "high" }, efforts: ["low", "medium", "high"] };
const RESETS = Date.now() + 2 * 60 * 60_000;
const limits = (used: number): AgentCliLimits => ({
  cli: "claude-code",
  cliName: "Claude Code",
  account: "team",
  shown: { usedPercent: used, resetsAt: RESETS },
  accounts: [{ name: "team", use: { limits: [] }, at: Date.now(), share: used, freeAt: null }],
});
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The conversation's own bar: the header the agent's name is in. */
const bar = (host: HTMLElement) => host.querySelector('a[data-agent-link="name"]')?.closest("header") as HTMLElement | null;
// The confirmation drawn in the bar, closed, is not one of its buttons.
const named = (root: ParentNode) => [...root.querySelectorAll("button, a")].filter((one) => !one.closest("dialog")).map((one) => one.getAttribute("aria-label") ?? one.textContent?.trim() ?? "").filter(Boolean);
const more = () => dom.document.querySelector('[role="dialog"][aria-label="This conversation"]') as HTMLElement | null;
const rowTitles = () => [...(more()?.querySelectorAll("[data-conversation-more-rows] > button, [data-conversation-more-rows] > a") ?? [])].map((one) => one.querySelector("span.font-semibold")?.textContent ?? "");
const rowNamed = (title: string) => [...(more()?.querySelectorAll("[data-conversation-more-rows] > *") ?? [])].find((one) => one.querySelector("span.font-semibold")?.textContent === title) as HTMLElement | undefined;

async function drawn(width: number, used: number, act?: (host: HTMLElement) => Promise<void>) {
  dom.happyDOM.setViewport({ width, height: 844 });
  // Its agent on a coding CLI, as its row of the agents says: only such an agent is asked for its limits.
  const status = WIRE["/status"] as { agents: Record<string, unknown>[] } & Record<string, unknown>;
  const onCli = { ...status, agents: status.agents.map((agent) => ({ ...agent, external: { cli: "claude-code", profile: "default", name: "Claude Code" } })) };
  answer({ "/status": ok(onCli), "/chat/choices?session=ses_1": ok(OWN), "/agents/nouva/cli-limits": ok(limits(used)) });
  const seen = { buttons: [] as string[], name: false };
  await renderPage("/chat/ses_1", async (host) => {
    await eventually(() => bar(host) !== null && (width < 768 ? more() !== null : bar(host)!.querySelector("[data-limit-ring]") !== null), 4_000, "the bar");
    // The ring is asked for: on a phone it is waited for in More, where it always is.
    if (width < 768) await eventually(() => more()!.querySelector("[data-limit-ring]") !== null, 3_000, "the use's row");
    seen.buttons = named(bar(host)!);
    seen.name = bar(host)!.querySelector('[data-agent-link="name"]')?.textContent === "Nouva";
    await act?.(host);
  });
  return seen;
}

describe("a conversation's bar on a phone", () => {
  test("keeps the way back, the agent and More; the model, History and a new chat are rows of More's sheet", async () => {
    const seen = { titles: [] as string[], model: "", use: "" };
    const bar = await drawn(390, 7, async (host) => {
      (host.querySelector("[data-conversation-more]") as HTMLButtonElement).click();
      await eventually(() => more()?.hasAttribute("data-open") === true, 2_000, "More's sheet");
      seen.titles = rowTitles();
      seen.model = rowNamed("Model")?.textContent ?? "";
      seen.use = rowNamed("Claude Code use")?.textContent ?? "";
    });
    expect(bar.buttons).toEqual(["Back to chats", "Nouva", "More for this conversation"]);
    expect(bar.name).toBe(true);
    expect(seen.titles).toEqual(["Model", "Claude Code use", "History", "New chat", "Work notes", "Rename", "Delete this conversation"]);
    expect(seen.model).toBe("Modelclaude-opus-5-5 · high");
    expect(seen.use).toBe(`Claude Code use7% used · starts again at ${clock(RESETS)}`);
  });

  test("the ring stands in the bar again from 80%", async () => {
    const seen = await drawn(390, 85);
    expect(seen.buttons).toEqual(["Back to chats", "Nouva", "Claude Code use: 85%, on the account team", "More for this conversation"]);
  });

  test("a row puts More away and opens its own panel; History's row opens the conversations", async () => {
    const seen = { model: false, moreOpen: true, history: "" };
    await drawn(390, 7, async (host) => {
      (host.querySelector("[data-conversation-more]") as HTMLButtonElement).click();
      await eventually(() => more()?.hasAttribute("data-open") === true, 2_000, "More's sheet");
      (rowNamed("Model") as HTMLButtonElement).click();
      const model = () => dom.document.querySelector('[role="dialog"][aria-label="Model and effort for this conversation"]');
      await eventually(() => model()?.hasAttribute("data-open") === true, 2_000, "the model's sheet");
      seen.model = true;
      seen.moreOpen = more()!.hasAttribute("data-open");
      (model()!.querySelector('button[aria-label^="Close"]') as unknown as HTMLButtonElement).click();
      (host.querySelector("[data-conversation-more]") as HTMLButtonElement).click();
      await eventually(() => more()?.hasAttribute("data-open") === true, 2_000, "More again");
      (rowNamed("History") as HTMLButtonElement).click();
      await eventually(() => rowNamed("History")?.getAttribute("aria-expanded") === "true", 2_000, "History open");
      seen.history = String(more()!.hasAttribute("data-open"));
    });
    expect(seen).toEqual({ model: true, moreOpen: false, history: "false" });
  });
});

describe("from a tablet's width", () => {
  test("the bar keeps its own buttons, and More is the menu under its button", async () => {
    const seen = await drawn(1024, 7);
    // The way back is drawn and hidden by its class from a tablet's width (`md:hidden`).
    expect(seen.buttons).toEqual(["Back to chats", "Nouva", "Claude Code use: 7%, on the account team", "Model and effort for this conversation: claude-opus-5-5 · high", "Nouva's conversations", "New chat with Nouva", "More for this conversation"]);
    expect(more()).toBeNull();
  });
});
