/**
 * A press on a form's words where several controls sit under them: it reaches none.
 *
 * Each of these was one label around its controls, and a label hands a press on its words or its hint to its first
 * control: "Days" picked Monday, the hint under a person's accounts took the first account off, "What it may do
 * without asking" chose the first answer, "Provider" and "Account" opened their lists. Each is a group now, named for
 * a screen reader by the same words. Which forms these are is `field-one-control.test.ts`'s to find.
 */

import { describe, expect, test } from "bun:test";
import { answer, buttons, press, renderPage, type, useMountHarness, WIRE } from "./mount-harness.ts";
import { automation, detail, ok } from "./automation-fixtures.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const CONTROLS = "input, select, textarea, button, a";
const named = (host: HTMLElement, label: string) => [...host.querySelectorAll<HTMLElement>('label, [role="group"]')].find((one) => one.querySelector(":scope > span")?.textContent === label);
const drawn = (host: HTMLElement, label: string) => eventually(() => named(host, label) !== undefined, 3_000, `"${label}" drawn`);

/** Presses the words and the hint under a form's name, as a thumb beside a control does, and says what it is and which of its controls a press reached. */
function pressWords(host: HTMLElement, label: string): { is: string; name: string | null; lines: number; reached: string[] } {
  const field = named(host, label)!;
  const reached: string[] = [];
  const heard = (event: Event) => void reached.push((event.currentTarget as HTMLElement).tagName.toLowerCase());
  const controls = [...field.querySelectorAll<HTMLElement>(CONTROLS)];
  const lines = [...field.querySelectorAll<HTMLElement>(":scope > span")];
  for (const one of controls) one.addEventListener("click", heard);
  for (const line of lines) line.click();
  for (const one of controls) one.removeEventListener("click", heard);
  return { is: `${field.tagName.toLowerCase()}:${field.getAttribute("role")}`, name: field.getAttribute("aria-label"), lines: lines.length, reached };
}
const group = (label: string, lines = 2) => ({ is: "div:group", name: label, lines, reached: [] });
const lists = (host: HTMLElement) => host.ownerDocument.body.querySelectorAll('[role="listbox"]').length;

describe("a press on the words over several controls", () => {
  test("a person's accounts: none is taken off, and the box to add one has a name of its own", async () => {
    answer({ "/people": ok({ people: [] }) });
    await renderPage("/people", async (host) => {
      await eventually(() => buttons(host).includes("Add Person"), 3_000, "the page");
      press(host, "Add Person");
      await drawn(host, "Accounts (optional)");
      const box = host.querySelector<HTMLInputElement>('input[aria-label="An account to add"]')!;
      for (const id of ["telegram:5550001111", "discord:214"]) {
        type(box, id);
        await eventually(() => [...host.querySelectorAll("button")].some((one) => one.textContent?.trim() === "Add id" && !one.disabled), 2_000, "Add id offered");
        press(host, "Add id");
        await eventually(() => host.querySelector(`[aria-label="Remove ${id}"]`) !== null, 2_000, `${id} listed`);
      }
      expect(pressWords(host, "Accounts (optional)")).toEqual(group("Accounts (optional)"));
      expect([...host.querySelectorAll('[aria-label^="Remove "]')].map((one) => one.getAttribute("aria-label"))).toEqual(["Remove telegram:5550001111", "Remove discord:214"]);
      // One control under its own words is still a label: a press on "Display Name", or on its hint, goes to its box.
      expect(pressWords(host, "Display Name")).toEqual({ is: "label:null", name: null, lines: 2, reached: ["input", "input"] });
    });
  });

  test("when an automation runs: no day is picked, and neither the count nor its unit is pressed", async () => {
    answer({ "/automations/cron_e": detail(automation({ trigger: { kind: "cron", expr: "0 7 * * *" } })) });
    await renderPage("/automations/cron_e", async (host) => {
      await eventually(() => host.querySelector('section[aria-label="Start"] button') !== null, 3_000, "the start");
      host.querySelector<HTMLElement>('section[aria-label="Start"] button')!.click();
      await drawn(host, "Days");
      const days = () => [...named(host, "Days")!.querySelectorAll("button")].map((day) => day.getAttribute("aria-pressed"));
      expect(days()).toEqual(Array(7).fill("false"));
      expect(pressWords(host, "Days")).toEqual(group("Days"));
      expect(days()).toEqual(Array(7).fill("false"));
      press(host, "Every…");
      await drawn(host, "Run every");
      expect(pressWords(host, "Run every")).toEqual(group("Run every"));
      const field = named(host, "Run every")!;
      expect([field.querySelector("input")?.getAttribute("aria-label"), field.querySelector("select")?.getAttribute("aria-label")]).toEqual(["How many", "Unit"]);
    });
  });

  test("a secret's details: no row's box is pressed", async () => {
    await renderPage("/secrets", async (host) => {
      await eventually(() => buttons(host).includes("Add Secret"), 3_000, "the page");
      press(host, "Add Secret");
      await drawn(host, "Details (optional)");
      expect(pressWords(host, "Details (optional)")).toEqual(group("Details (optional)"));
      expect(named(host, "Details (optional)")!.querySelectorAll("input")).toHaveLength(4);
    });
  });

  test("what a coding CLI's agent may do without asking: the first answer is not chosen", async () => {
    const STATUS = WIRE["/status"] as { agents: Record<string, unknown>[] };
    answer({
      "/status": ok({ ...STATUS, agents: [{ ...STATUS.agents[0]!, external: { cli: "claude-code", profile: "default", name: "Claude Code" } }] }),
      "/external-clis": ok({ clis: [{ id: "claude-code", name: "Claude Code", installed: true, install: "", experimental: false }] }),
      "/agents/nouva/cli": ok({ cli: "claude-code", profile: "default", permissions: "risky", model: null, models: [], effort: null, efforts: [], effortChoices: ["low", "medium", "high"], effortDefault: null, unavailable: null }),
      "/agents/nouva/cli/profiles": ok({ profiles: [{ name: "default", inUse: true, signedIn: true, reason: null }], separate: false, models: [] }),
      "/cli-accounts": ok({ clis: [] }),
      "/external-clis/claude-code/job": ok({ job: null }),
    });
    await renderPage("/agents/nouva/brain", async (host) => {
      await drawn(host, "What it may do without asking");
      const chosen = () => [...host.querySelectorAll<HTMLInputElement>('input[name="preset"]')].map((one) => one.checked);
      await eventually(() => chosen()[1] === true, 2_000, "the agent's own answer");
      expect(pressWords(host, "What it may do without asking")).toEqual(group("What it may do without asking"));
      expect(chosen()).toEqual([false, true, false]);
      // Each answer is still its own label: a press on its words chooses it.
      [...host.querySelectorAll<HTMLElement>('input[name="preset"]')][2]!.closest("label")!.querySelector("span")!.click();
      await eventually(() => chosen()[2] === true, 2_000, "the answer pressed");
    });
  });

  test("a new agent's provider and a coding CLI's account: neither list opens", async () => {
    answer({
      "/providers": ok({ providers: [{ name: "gate", kind: "openai", baseUrl: "https://gate.test/v1", apiKeySecret: "gate", hasCredential: true, builtIn: false, headers: {} }, { name: "nougate", kind: "openai", baseUrl: "http://127.0.0.1:18256/v1", apiKeySecret: null, hasCredential: false, builtIn: true, headers: {}, bundled: "off" }], editable: true }),
      "/external-clis": ok({ room: { enough: true, bytes: 2 ** 31, needs: 2 ** 29 }, clis: [{ id: "claude-code", name: "Claude Code", command: "claude-agent-acp", installed: true, version: "0.95.0", install: "", experimental: false }] }),
      "/cli-accounts": ok({ clis: [{ id: "claude-code", name: "Claude Code", installed: true, install: "", shared: true, canLogin: true, accounts: [{ name: "team", signedIn: true, agents: [] }] }] }),
    });
    await renderPage("/agents", async (host) => {
      await eventually(() => buttons(host).includes("New Agent"), 3_000, "the page");
      press(host, "New Agent");
      await drawn(host, "Provider");
      await eventually(() => named(host, "Provider")!.querySelector("a") !== null, 2_000, "the way to Nougate under the list");
      expect(pressWords(host, "Provider")).toEqual(group("Provider"));
      expect(lists(host)).toBe(0);
      const cli = () => [...host.querySelectorAll<HTMLElement>('button[role="radio"]')].find((one) => one.textContent?.includes("Claude Code"));
      await eventually(() => cli() !== undefined, 2_000, "Claude Code offered");
      cli()!.click();
      await drawn(host, "Account");
      expect(pressWords(host, "Account")).toEqual(group("Account"));
      expect(lists(host)).toBe(0);
    });
  });
});
