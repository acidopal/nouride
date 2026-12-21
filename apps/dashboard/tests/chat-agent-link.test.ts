/**
 * A chat's head leads to its agent: its cat and its name are a link to the Agents page with that agent opened there,
 * named in the address. The page shows it as one picked in the Office is, its card under the Office, whether or not
 * the Office has a seat for it.
 */

import { describe, expect, test } from "bun:test";
import type { AgentSummary } from "@nouride/wire";
import { answer, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const text = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
/** The agent's card under the Office, by whose it is; and the cats the Office marks as picked. */
const picked = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-agent-picked]");
const pickedId = (host: HTMLElement) => picked(host)?.dataset.agentPicked ?? null;
const marked = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-office] button[aria-pressed='true']")].length;

describe("the head of a chat with one agent", () => {
  test("its cat and its name lead to the Agents page with that agent named in the address; the name alone is a keyboard's", async () => {
    await renderPage("/chat?agent=nouva", async (host, app) => {
      await eventually(() => host.querySelector('[data-agent-link="name"]') !== null, 3_000, "the head");
      const name = host.querySelector<HTMLAnchorElement>('[data-agent-link="name"]')!;
      const face = host.querySelector<HTMLAnchorElement>('[data-agent-link="face"]');
      expect([text(name), name.getAttribute("href")]).toEqual(["Nouva", "/dashboard/agents?agent=nouva"]);
      expect([face?.getAttribute("href"), face?.getAttribute("tabindex"), face?.getAttribute("aria-hidden")]).toEqual(["/dashboard/agents?agent=nouva", "-1", "true"]);
      name.click();
      await eventually(() => app.location() === "/agents" && app.search().agent === "nouva", 3_000, "the Agents page, the agent in its address");
      await eventually(() => pickedId(host) === "nouva", 3_000, "the agent opened there");
    });
  });
});

describe("the Agents page, with an agent named in its address", () => {
  test("opens that agent as one picked in the Office is; closed, the address lets go of it, so the same link opens it again", async () => {
    await renderPage("/agents?agent=nouva", async (host, app) => {
      await eventually(() => pickedId(host) === "nouva", 3_000, "the agent opened");
      // Its cat is marked in the Office, and its card is under the Office.
      expect(marked(host)).toBe(1);
      picked(host)!.querySelector<HTMLButtonElement>('button[aria-label^="Close"]')!.click();
      await eventually(() => app.search().agent === undefined && pickedId(host) === null, 3_000, "closed, and the address without it");
      expect([app.location(), marked(host)]).toEqual(["/agents", 0]);
    });
  });

  test("past the Office's seats it has no cat there and is opened all the same", async () => {
    const STATUS = WIRE["/status"] as { agents: AgentSummary[] };
    const many = Array.from({ length: 30 }, (_, at) => ({ ...STATUS.agents[0]!, id: `agent-${at}`, displayName: `Agent ${at}` }));
    answer({ "/status": ok({ ...STATUS, agents: many }) });
    await renderPage("/agents?agent=agent-29", async (host) => {
      await eventually(() => pickedId(host) === "agent-29", 3_000, "the last of thirty opened");
      expect(text(picked(host))).toContain("Agent 29");
      // No cat of its own to mark: the Office seats fewer than thirty.
      expect([host.querySelectorAll("[data-office] button[aria-pressed]").length < 30, marked(host)]).toEqual([true, 0]);
    });
  });

  test("an id no agent has opens nothing, and the page is as it is without one", async () => {
    await renderPage("/agents?agent=nobody", async (host) => {
      await eventually(() => text(host).includes("Nouva"), 3_000, "the list");
      expect(host.querySelector("[data-agent-picked]")).toBeNull();
    });
  });
});
