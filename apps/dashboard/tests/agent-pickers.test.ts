/**
 * The agent pickers, each mounted on its own: one agent from a dropdown with faces and a field to type into
 * (`AgentSelect`, with every agent as a filter's first row), several as chips over the same list
 * (`AgentMultiSelect`), one from a list drawn in place where a chat is started (`AgentPickList`), and a model provider
 * from the same kind of dropdown (`ProviderSelect`). What each does is its own here, not a page's.
 */

import { expect, test } from "bun:test";
import { type, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const PICKS = [
  { value: "nouva", name: "Nouva", about: "Leads the work and plans it", words: "Nouva (orchestrator)" },
  { value: "nix", name: "Nix", about: null },
  { value: "nox", name: "Nox", about: "Financial Strategist", detail: "12" },
];

/** A component on a page of its own, drawn again by `draw` as its answer changes. React is imported once the harness has its window. */
async function page() {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  return { React, host, root, done: () => (root.unmount(), host.remove()) };
}

const listed = (label: string) => [...document.querySelectorAll(`[role="listbox"][aria-label="${label}"] [role="option"]`)];
const rowWords = (label: string) => listed(label).map((row) => row.querySelector("span.truncate")?.textContent?.trim() ?? "");
const finder = () => document.querySelector('input[aria-label="Find an agent"]') as HTMLInputElement | null;

test("AgentSelect: each agent with a face and its words, every agent as a filter's first row, and a name typed narrows the list", async () => {
  const { React, host, root, done } = await page();
  const { AgentSelect } = await import("@/commons/components/agents/AgentSelect");
  const picked: string[] = [];
  const draw = (value: string) => root.render(React.createElement(AgentSelect<string>, { label: "Agent", every: "Every agent", picks: PICKS, value, onChange: (next: string) => (picked.push(next), draw(next)) }));
  draw("");
  const button = () => host.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  await eventually(() => button() !== null, 2_000, "the button");
  expect(button().getAttribute("aria-label")).toBe("Agent: Every agent");
  button().click();
  await eventually(() => listed("Agent").length === 4, 2_000, "the list");
  expect(rowWords("Agent")).toEqual(["Every agent", "Nouva (orchestrator)", "Nix", "Nox"]);
  // A face, or its initial, before every row: the row for all of them has a mark of its own, never a letter.
  expect(listed("Agent").map((row) => row.querySelector("[aria-hidden='true']")?.textContent?.trim() ?? "")).toEqual(["", "N", "N", "N"]);
  // How many of the list's rows are an agent's, at its row's far side.
  expect(listed("Agent")[3]!.textContent).toContain("12");

  type(finder()!, "ni");
  await eventually(() => listed("Agent").length === 1, 2_000, "the list narrowed");
  expect(rowWords("Agent")).toEqual(["Nix"]);
  (listed("Agent")[0]!.querySelector("button") as HTMLButtonElement).click();
  await eventually(() => button().getAttribute("aria-label") === "Agent: Nix", 2_000, "the pick on the button");
  expect(picked).toEqual(["nix"]);
  done();
});

test("AgentSelect: a name that is nobody's says so, in the picker's words", async () => {
  const { React, host, root, done } = await page();
  const { AgentSelect } = await import("@/commons/components/agents/AgentSelect");
  root.render(React.createElement(AgentSelect<string>, { label: "Agent", picks: PICKS, value: "nix", onChange: () => {} }));
  await eventually(() => host.querySelector('button[aria-haspopup="listbox"]') !== null, 2_000, "the button");
  (host.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement).click();
  await eventually(() => finder() !== null, 2_000, "the field");
  // With no `every`, one agent must be picked: no row for all of them.
  expect(rowWords("Agent")).toEqual(["Nouva (orchestrator)", "Nix", "Nox"]);
  type(finder()!, "zed");
  await eventually(() => listed("Agent").length === 0, 2_000, "nothing found");
  expect(document.querySelector('[role="listbox"][aria-label="Agent"]')?.textContent).toBe("No agent matches “zed”");
  done();
});

test("AgentSelect: an agent is found by what it is for, in another form of the word too, and its row says what that is while something is typed", async () => {
  const { React, host, root, done } = await page();
  const { AgentSelect } = await import("@/commons/components/agents/AgentSelect");
  root.render(React.createElement(AgentSelect<string>, { label: "Agent", picks: PICKS, value: "nix", onChange: () => {} }));
  await eventually(() => host.querySelector('button[aria-haspopup="listbox"]') !== null, 2_000, "the button");
  (host.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement).click();
  await eventually(() => listed("Agent").length === 3, 2_000, "the list");
  // Nothing typed: a row is its name, as many of them on a screen as before.
  expect(document.querySelector('[role="listbox"][aria-label="Agent"]')!.textContent).not.toContain("Financial Strategist");
  type(finder()!, "finance");
  await eventually(() => listed("Agent").length === 1, 2_000, "the one whose work it is");
  expect(rowWords("Agent")).toEqual(["Nox"]);
  expect(listed("Agent")[0]!.textContent).toContain("Financial Strategist");
  // By its id as well, which is what a tag types.
  type(finder()!, "nouva plan");
  await eventually(() => rowWords("Agent")[0] === "Nouva (orchestrator)", 2_000, "a name and a word of its role together");
  expect(listed("Agent")).toHaveLength(1);
  done();
});

test("AgentMultiSelect: the picked ones are chips in the order picked, the list offers only the rest, and a chip's button takes it off", async () => {
  const { React, host, root, done } = await page();
  const { AgentMultiSelect } = await import("@/commons/components/agents/AgentMultiSelect");
  const told: string[][] = [];
  const draw = (selected: string[]) =>
    root.render(React.createElement(AgentMultiSelect, { label: "Agents in this room", picks: PICKS, selected, none: "Nobody yet.", onChange: (next: string[]) => (told.push(next), draw(next)) }));
  draw([]);
  const chips = () => [...host.querySelectorAll("[data-agent-chip]")].map((chip) => chip.getAttribute("data-agent-chip"));
  const add = () => host.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement | null;
  await eventually(() => add() !== null, 2_000, "the list's button");
  expect(host.textContent).toContain("Nobody yet.");
  expect(chips()).toEqual([]);

  add()!.click();
  await eventually(() => listed("Add an agent").length === 3, 2_000, "the list");
  (listed("Add an agent")[2]!.querySelector("button") as HTMLButtonElement).click();
  await eventually(() => chips().length === 1, 2_000, "the first chip");
  add()!.click();
  await eventually(() => listed("Add an agent").length === 2, 2_000, "the list without the one picked");
  // The one picked is no longer offered: a press always adds.
  expect(rowWords("Add an agent")).toEqual(["Nouva (orchestrator)", "Nix"]);
  (listed("Add an agent")[0]!.querySelector("button") as HTMLButtonElement).click();
  await eventually(() => chips().length === 2, 2_000, "the second chip");
  expect(chips()).toEqual(["nox", "nouva"]);
  expect(host.textContent).not.toContain("Nobody yet.");

  (host.querySelector('button[aria-label="Take Nox off"]') as HTMLButtonElement).click();
  await eventually(() => chips().length === 1, 2_000, "the chip gone");
  expect(told).toEqual([["nox"], ["nox", "nouva"], ["nouva"]]);
  done();
});

test("AgentMultiSelect: with every agent picked there is nothing left to add, and one the list no longer has can still be taken off", async () => {
  const { React, host, root, done } = await page();
  const { AgentMultiSelect } = await import("@/commons/components/agents/AgentMultiSelect");
  const told: string[][] = [];
  root.render(React.createElement(AgentMultiSelect, { label: "Agents", picks: PICKS, selected: ["nouva", "nix", "nox", "gone"], onChange: (next: string[]) => void told.push(next) }));
  await eventually(() => host.querySelectorAll("[data-agent-chip]").length === 4, 2_000, "the chips");
  expect(host.querySelector('button[aria-haspopup="listbox"]')).toBeNull();
  (host.querySelector('button[aria-label="Take gone off"]') as HTMLButtonElement).click();
  expect(told).toEqual([["nouva", "nix", "nox"]]);
  done();
});

test("AgentPickList: a name, an id or a role typed narrows the agents, Enter picks the one the keys are on, and the one the place is on is marked", async () => {
  const { React, host, root, done } = await page();
  const { AgentPickList } = await import("@/commons/components/agents/AgentPickList");
  const picked: string[] = [];
  const agents = [
    { id: "nouva", displayName: "Nouva", headline: "Runs the house", access: "pair" as const },
    { id: "helper-7", displayName: "Nix the Fox", headline: null, access: "pair" as const },
    { id: "nox", displayName: "Nox", headline: "Financial Strategist", access: "open" as const },
  ];
  root.render(React.createElement(AgentPickList, { agents, looks: new Map(), orchestrator: "nouva", current: "nox", onPick: (id: string) => void picked.push(id) }));
  const rows = () => [...host.querySelectorAll('[role="listbox"] [role="option"]')];
  await eventually(() => rows().length === 3, 2_000, "the agents");
  expect(rows().map((row) => row.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
  // What each is, beside its name: the orchestrator, and one open to everyone; its headline under it.
  expect(rows()[0]!.textContent).toContain("Orchestrator");
  expect(rows()[0]!.textContent).toContain("Runs the house");
  expect(rows()[2]!.textContent).toContain("Open");

  const field = host.querySelector('input[aria-label="Find an agent"]') as HTMLInputElement;
  type(field, "fox");
  await eventually(() => rows().length === 1, 2_000, "the list narrowed by a name");
  field.dispatchEvent(new (window as unknown as typeof globalThis).KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(picked).toEqual(["helper-7"]);
  // By its id too, where its name says something else.
  type(field, "helper");
  await eventually(() => rows().length === 1 && rows()[0]!.textContent!.includes("Nix the Fox"), 2_000, "the list narrowed by an id");
  // And by what it is for, in another form of the word than its headline has.
  type(field, "finance");
  await eventually(() => rows().length === 1 && rows()[0]!.textContent!.includes("Financial Strategist"), 2_000, "the list narrowed by a role");
  type(field, "zzz");
  await eventually(() => rows().length === 0, 2_000, "nobody found");
  expect(host.querySelector('[role="listbox"]')?.textContent).toBe("No agent matches “zzz”");
  done();
});

test("AgentFilter: a list's filter starts on every agent, tells the agent picked, and tells nothing picked when every agent is picked again", async () => {
  const { React, host, root, done } = await page();
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { AgentFilter } = await import("@/commons/components/agents/AgentFilter");
  const told: (string | undefined)[] = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const draw = (value: string | undefined) =>
    root.render(React.createElement(QueryClientProvider, { client }, React.createElement(AgentFilter, { agents: ["nouva"], value, onChange: (next: string | undefined) => (told.push(next), draw(next)) })));
  // An agent the address names that the list does not hold is still offered, so the filter shows what is in force.
  draw("retired");
  const button = () => host.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  await eventually(() => button()?.getAttribute("aria-label") === "Agent: retired", 2_000, "the agent the address names");
  button().click();
  await eventually(() => listed("Agent").length === 3, 2_000, "the list");
  expect(rowWords("Agent")[0]).toBe("Every agent");
  (listed("Agent")[0]!.querySelector("button") as HTMLButtonElement).click();
  await eventually(() => button().getAttribute("aria-label") === "Agent: Every agent", 2_000, "every agent again");
  // Nothing picked is told as nothing, never as an agent with an empty name: a page reads it as no filter at all.
  expect(told).toEqual([undefined]);
  client.clear();
  done();
});

test("ProviderSelect: a provider is picked from a list a name can be typed into, one with no key says so, and one no longer offered is still named", async () => {
  const { React, host, root, done } = await page();
  const { ProviderSelect } = await import("@/commons/components/providers/ProviderSelect");
  const picked: string[] = [];
  const profiles = [{ name: "nougate", hasCredential: true }, { name: "ollama", hasCredential: false }, { name: "openrouter" }];
  const draw = (value: string) => root.render(React.createElement(ProviderSelect, { profiles, value, onChange: (next: string) => (picked.push(next), draw(next)) }));
  draw("retired");
  const button = () => host.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  await eventually(() => button() !== null, 2_000, "the button");
  // The one the agent is on, though the list no longer has it: shown by name, never as a choice it does not have.
  expect(button().getAttribute("aria-label")).toBe("Provider: retired");
  button().click();
  await eventually(() => listed("Provider").length === 3, 2_000, "the list");
  expect(listed("Provider").map((row) => row.textContent?.trim())).toEqual(["nougate", "ollamaNo API key", "openrouter"]);
  type(document.querySelector('input[aria-label="Find a provider"]') as HTMLInputElement, "open");
  await eventually(() => listed("Provider").length === 1, 2_000, "the list narrowed");
  (listed("Provider")[0]!.querySelector("button") as HTMLButtonElement).click();
  await eventually(() => button().getAttribute("aria-label") === "Provider: openrouter", 2_000, "the pick");
  expect(picked).toEqual(["openrouter"]);
  done();
});
