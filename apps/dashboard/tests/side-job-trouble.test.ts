/**
 * An agent's side jobs that cannot be answered are said on its own page (`SideJobTrouble`): the quick reply to a
 * message sent while it works, an image read, a skill learned, a side question, a conversation's name, where one
 * failed for a reason that will not pass by itself. Once a job, with how often and on which model, however many
 * messages met it. The Memory settings keep to the install's own three helpers.
 */

import { describe, expect, test } from "bun:test";
import type { AgentCli, AgentSummary } from "@nouride/wire";
import { answer, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const STATUS = WIRE["/status"] as { agents: AgentSummary[] };
const ON_CLAUDE = { external: { cli: "claude-code", profile: "default", name: "Claude Code" } };
const CLI = { cli: "claude-code", profile: "default", permissions: "folder", model: null, models: [], effort: null, efforts: [], effortChoices: ["low", "medium", "high"], effortDefault: null, unavailable: null } as unknown as AgentCli;
const at = (ago: number) => Date.now() - ago;
const REFUSED = { job: "steering reply", agentId: "nouva", count: 12, model: "main/gemini-gone", last: "401 : invalid api key for gemini-gone", at: at(5 * 60_000) };

const pages = (helpers: unknown[], agent: Partial<AgentSummary> = ON_CLAUDE) => ({
  "/status": ok({ ...STATUS, agents: [{ ...STATUS.agents[0]!, ...agent }], helpers }),
  "/external-clis": ok({ clis: [{ id: "claude-code", name: "Claude Code", installed: true, install: "", experimental: false }] }),
  "/agents/nouva/cli": ok(CLI),
  "/agents/nouva/cli/profiles": ok({ profiles: [{ name: "default", inUse: true, signedIn: true, reason: null }], separate: false, models: [] }),
  "/cli-accounts": ok({ clis: [] }),
});
const text = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const trouble = (host: HTMLElement) => host.querySelector("[data-side-job-trouble]");

describe("a side job that cannot be answered, on the agent's Brain tab", () => {
  test("is said once for the job: what it is, how often, when last, on which model, and where to change it", async () => {
    answer(pages([REFUSED]));
    await renderPage("/agents/nouva/brain", async (host) => {
      await eventually(() => trouble(host) !== null, 3_000, "the notice");
      expect(host.querySelectorAll("[data-side-job]")).toHaveLength(1);
      expect(text(trouble(host))).toContain("The quick reply to a message sent while it works could not be answered 12 time(s) in the last 24 hours, most recently 5 min ago, on main/gemini-gone.");
      expect(text(trouble(host))).toContain("This clears when the job is next answered, at the latest 24 hours after its last failure.");
      expect([...trouble(host)!.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["/dashboard/models"]);
    });
  });

  test("each of its jobs has its line, and another agent's and the install's own helpers have none here", async () => {
    answer(pages([REFUSED, { ...REFUSED, job: "learning", count: 2 }, { ...REFUSED, agentId: "nix", job: "image" }, { job: "memory pass", count: 4, model: "nougate/gemini-old", last: "404", at: at(60_000) }]));
    await renderPage("/agents/nouva/brain", async (host) => {
      await eventually(() => trouble(host) !== null, 3_000, "the notice");
      expect([...host.querySelectorAll("[data-side-job]")].map((line) => line.getAttribute("data-side-job"))).toEqual(["steering reply", "learning"]);
      expect(text(trouble(host))).toContain("Learning a skill could not be answered 2 time(s)");
      expect(text(trouble(host))).not.toContain("Reading an image");
      expect(text(trouble(host))).not.toContain("gemini-old");
    });
  });

  test("an agent a model answers is told the same way, and one with nothing failing is told nothing", async () => {
    answer(pages([{ ...REFUSED, job: "side question" }], {}));
    await renderPage("/agents/nouva/brain", async (host) => {
      await eventually(() => trouble(host) !== null, 3_000, "the notice");
      expect(text(trouble(host))).toContain("A side question (/btw) could not be answered 12 time(s)");
    });
    answer(pages([]));
    await renderPage("/agents/nouva/brain", async (host) => {
      await eventually(() => text(host).includes("Claude Code answers"), 3_000, "the page");
      expect(trouble(host)).toBeNull();
    });
  });
});

describe("the Memory settings' helper status", () => {
  test("keeps to the install's own helpers: an agent's side job is not listed there, and does not make it say something is failing", async () => {
    answer({ "/status": ok({ ...STATUS, helpers: [REFUSED] }) });
    await renderPage("/memories", async (host) => {
      const tab = [...host.querySelectorAll('[role="tablist"] > [role="tab"]')].find((one) => one.textContent?.startsWith("Settings")) as HTMLElement;
      tab.click();
      await eventually(() => text(host).includes("Working, nothing is failing."), 3_000, "the helper status");
      expect(text(host)).not.toContain("gemini-gone");
    });
  });
});
