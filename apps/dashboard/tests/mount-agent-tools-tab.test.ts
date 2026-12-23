/**
 * An agent's tools, on a tab of their own: under Settings, among the budgets and the name, a person looking for what
 * an agent can do did not find them. What each test holds: the tab in the agent's bar, beside Access; the switches on
 * it and not on Settings; an agent on every tool (`*`, which the daemon hands as the whole list) with every box ticked;
 * the Every tool box, which is the star: ticked, the boxes are locked on and `*` is saved; unticked, they are picked
 * one by one and saved as a list, every one of today's included; under each switch what the tool does, never a state;
 * and a tool the agent holds whatever its own switch says (it comes with another that is on, or a coding CLI answers
 * the agent) ticked and locked, with what holds it.
 */

import { describe, expect, test } from "bun:test";
import { act } from "react";
import { answer, enabled, press, recordPosts, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const PRESETS = WIRE["/setup/presets"] as { groups: { label: string; tools: string[] }[]; lines: Record<string, string>; comesWith: Record<string, string>; alsoEnds: Record<string, string>; cliHolds: string[]; presets: { id: string; tools: string[] }[] };
/** The tools another one brings: locked on while that one is ticked. */
const BROUGHT = Object.keys(PRESETS.comesWith);
const EIGHT = ["ask_agent", "attachment_read", "notes", "mission", "work", "schedule", "persona", "skill_root"];
const STATUS = WIRE["/status"] as { agents: { id: string; tools: string[] }[] } & Record<string, unknown>;

describe("an agent's Tools tab", () => {
  test("in the agent's bar, after Access, and it holds the switches Settings no longer does", async () => {
    const tabs: string[] = [];
    let saveOnTools = false;
    await renderPage("/agents/nouva/tools", async (host) => {
      await eventually(() => host.textContent?.includes("Save tools") === true, 3_000, "the tools");
      saveOnTools = true;
      for (const link of host.querySelectorAll<HTMLAnchorElement>("a[href^='/dashboard/agents/nouva']")) tabs.push(link.textContent?.trim() ?? "");
    });
    expect(saveOnTools).toBe(true);
    expect(tabs.indexOf("Tools")).toBe(tabs.indexOf("Access") + 1);
    expect(await renderPage("/agents/nouva/settings")).not.toContain("Save tools");
  });

  test("an agent on every tool has every box ticked", async () => {
    const every = PRESETS.groups.flatMap((group) => group.tools);
    answer({ "/status": { status: 200, body: { ...STATUS, agents: STATUS.agents.map((agent) => (agent.id === "nouva" ? { ...agent, tools: every } : agent)) } } });
    const seen = { boxes: 0, unticked: [] as string[] };
    await renderPage("/agents/nouva/tools", async (host) => {
      await eventually(() => host.querySelectorAll("fieldset label").length === every.length, 3_000, "a box for each tool");
      const rows = [...host.querySelectorAll("fieldset label")];
      seen.boxes = rows.length;
      seen.unticked = rows.filter((row) => !row.querySelector<HTMLInputElement>("input")!.checked).map((row) => row.textContent ?? "");
    });
    expect(seen.boxes).toBe(every.length);
    expect(every).toContain("ask_choice");
    expect(seen.unticked).toEqual([]);
  });

  const every = PRESETS.groups.flatMap((group) => group.tools);
  const status = (star: boolean) => ({ ...STATUS, agents: STATUS.agents.map((agent) => (agent.id === "nouva" ? { ...agent, tools: every, everyTool: star } : agent)) });
  const EVERY = "[data-every-tool] input";
  const boxes = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>("fieldset label input")];
  const box = (host: HTMLElement, tool: string) => host.querySelector<HTMLInputElement>(`[data-tool="${tool}"] input`)!;
  const nameOf = (one: HTMLInputElement) => one.closest("label")?.textContent ?? "";
  /** Every switch is the person's to change, but the ones another ticked tool holds on. */
  const openButBrought = (host: HTMLElement) => boxes(host).every((one) => one.disabled === BROUGHT.includes(nameOf(one)));
  const on = (tools: string[], more: Record<string, unknown> = {}) => ({ ...STATUS, agents: STATUS.agents.map((agent) => (agent.id === "nouva" ? { ...agent, tools, everyTool: false, ...more } : agent)) });

  test("on `*`, Every tool is ticked and the boxes are locked on; unticked, they are picked one by one and saved as a list", async () => {
    answer({ "/status": { status: 200, body: status(true) } });
    const record = recordPosts({ "/agents/nouva/tools": { status: 200, body: { ok: true } } });
    const seen = { every: false, locked: false, saveOff: false, open: false, stillTicked: false };
    try {
      await renderPage("/agents/nouva/tools", async (host) => {
        await eventually(() => boxes(host).length === every.length, 3_000, "a box for each tool");
        seen.every = host.querySelector<HTMLInputElement>(EVERY)!.checked;
        seen.locked = boxes(host).every((box) => box.checked && box.disabled);
        seen.saveOff = [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Save tools")!.disabled;
        await act(async () => host.querySelector<HTMLInputElement>(EVERY)!.click());
        seen.open = openButBrought(host);
        seen.stillTicked = boxes(host).every((box) => box.checked);
        await act(async () => boxes(host).find((box) => box.closest("label")?.textContent === "exec")!.click());
        await enabled(host, "Save tools");
        await act(async () => press(host, "Save tools"));
        await eventually(() => record.posts.length > 0, 2_000, "the save");
      });
    } finally {
      record.restore();
    }
    expect(seen).toEqual({ every: true, locked: true, saveOff: true, open: true, stillTicked: true });
    expect(record.posts).toEqual([{ path: "/agents/nouva/tools", body: { tools: every.filter((tool) => tool !== "exec") } }]);
  });

  test("on a list, Every tool is unticked; ticked, it locks the boxes on and saves the star", async () => {
    answer({ "/status": { status: 200, body: status(false) } });
    const record = recordPosts({ "/agents/nouva/tools": { status: 200, body: { ok: true } } });
    const seen = { every: true, open: false, locked: false };
    try {
      await renderPage("/agents/nouva/tools", async (host) => {
        await eventually(() => boxes(host).length === every.length, 3_000, "a box for each tool");
        seen.every = host.querySelector<HTMLInputElement>(EVERY)!.checked;
        seen.open = openButBrought(host);
        await act(async () => host.querySelector<HTMLInputElement>(EVERY)!.click());
        seen.locked = boxes(host).every((box) => box.checked && box.disabled);
        await enabled(host, "Save tools");
        await act(async () => press(host, "Save tools"));
        await eventually(() => record.posts.length > 0, 2_000, "the save");
      });
    } finally {
      record.restore();
    }
    expect(seen).toEqual({ every: false, open: true, locked: true });
    expect(record.posts).toEqual([{ path: "/agents/nouva/tools", body: { tools: ["*"] } }]);
  });

  test("every tool an agent can hold has a switch, the eight that once followed the daemon among them, each in a group a person can read", async () => {
    let seen: Record<string, string> = {};
    await renderPage("/agents/nouva/tools", async (host) => {
      await eventually(() => boxes(host).length === every.length, 3_000, "a box for each tool");
      seen = Object.fromEntries([...host.querySelectorAll("fieldset")].flatMap((group) => [...group.querySelectorAll("label")].map((label) => [label.textContent ?? "", group.querySelector("legend")?.textContent ?? ""])));
    });
    expect(EIGHT.filter((name) => !(name in seen))).toEqual([]);
    expect(EIGHT.map((name) => seen[name])).not.toContain("Other");
    expect([seen.mission, seen.ask_agent, seen.attachment_read, seen.persona]).toEqual(["Missions and automations", "Planning and other agents", "Files", "Its own persona and skills"]);
  });

  test("under each switch, what the tool does: the daemon's own words for every tool, never a state, and they wrap on a phone", async () => {
    answer({ "/status": { status: 200, body: on(every) } });
    const seen = { lines: {} as Record<string, string>, classes: [] as string[], text: "" };
    await renderPage("/agents/nouva/tools", async (host) => {
      await eventually(() => host.querySelectorAll("[data-tool-line]").length === every.length, 3_000, "a line for each tool");
      seen.lines = Object.fromEntries([...host.querySelectorAll("[data-tool-line]")].map((line) => [line.getAttribute("data-tool-line")!, line.textContent ?? ""]));
      seen.classes = (host.querySelector('[data-tool-line="ask_agent"]')?.getAttribute("class") ?? "").split(/\s+/);
      seen.text = host.querySelector("fieldset")!.parentElement!.textContent ?? "";
    });
    expect(Object.keys(PRESETS.lines).sort()).toEqual([...every].sort());
    expect(seen.lines).toEqual(PRESETS.lines);
    expect(seen.lines.mission).toBe("Drafts long work as a mission, and looks after its missions.");
    expect(seen.classes).toEqual(expect.arrayContaining(["text-xs", "text-base-content/65", "[overflow-wrap:anywhere]"]));
    // Every tool is on here: nothing under a ticked switch reads as "off".
    expect(seen.text).not.toMatch(/\bOff\b|\bis off\b/);
  });

  test("what turning a switch off also ends is said as that, under the two switches it is true of, ticked or not", async () => {
    const read = async (tools: string[]) => {
      answer({ "/status": { status: 200, body: on(tools) } });
      let said: Record<string, string> = {};
      await renderPage("/agents/nouva/tools", async (host) => {
        await eventually(() => host.querySelector('[data-tool-also-ends="mission"]') !== null, 3_000, "the lines");
        said = Object.fromEntries([...host.querySelectorAll("[data-tool-also-ends]")].map((line) => [line.getAttribute("data-tool-also-ends")!, line.textContent ?? ""]));
      });
      return said;
    };
    const ticked = await read(every);
    expect(ticked).toEqual(PRESETS.alsoEnds);
    expect(ticked.mission).toBe("Turning it off also means no mission can be started for this agent. A mission that is running keeps its own.");
    expect(ticked.ask_agent).toBe("Turning it off also stops this agent handing work to another agent by tagging it in a group.");
    expect(await read(["read"])).toEqual(PRESETS.alsoEnds);
  });

  test("a tool that comes with another is ticked and locked while that one is on, with what holds it; its own switch once that one is off", async () => {
    expect(PRESETS.comesWith).toEqual({ skill_search: "skill_write", skill_install: "skill_write", secret_save: "exec", ask_choice: "send", agent_search: "ask_agent" });
    answer({ "/status": { status: 200, body: on(["read", "exec"]) } });
    const record = recordPosts({ "/agents/nouva/tools": { status: 200, body: { ok: true } } });
    const state = (host: HTMLElement, tool: string) => ({ ticked: box(host, tool).checked, locked: box(host, tool).disabled, why: host.querySelector(`[data-tool-held-by="${tool}"]`)?.textContent ?? null });
    const seen: Record<string, unknown> = {};
    try {
      await renderPage("/agents/nouva/tools", async (host) => {
        await eventually(() => boxes(host).length === every.length, 3_000, "a box for each tool");
        // `exec` is on the list and `secret_save` is not: held through `exec`, and drawn as it is held.
        seen.withExec = state(host, "secret_save");
        seen.otherBrought = ["skill_search", "ask_choice", "agent_search"].map((tool) => state(host, tool));
        seen.heldRows = [...host.querySelectorAll("[data-tool-held]")].map((row) => row.getAttribute("data-tool"));
        await act(async () => box(host, "exec").click());
        seen.withoutExec = state(host, "secret_save");
        // Saved as the list stands: the lock wrote nothing onto it.
        await enabled(host, "Save tools");
        await act(async () => press(host, "Save tools"));
        await eventually(() => record.posts.length > 0, 2_000, "the save");
        // Its own switch now: ticked by itself it stays on with `exec` off, and `exec` back on locks it again.
        await act(async () => box(host, "secret_save").click());
        seen.alone = state(host, "secret_save");
        await act(async () => box(host, "exec").click());
        seen.again = state(host, "secret_save");
      });
    } finally {
      record.restore();
    }
    const held = { ticked: true, locked: true, why: "Comes with exec: turn exec off to take it away." };
    expect(seen.withExec).toEqual(held);
    expect(seen.otherBrought).toEqual([{ ticked: false, locked: false, why: null }, { ticked: false, locked: false, why: null }, { ticked: false, locked: false, why: null }]);
    expect(seen.heldRows).toEqual(["secret_save"]);
    expect(seen.withoutExec).toEqual({ ticked: false, locked: false, why: null });
    expect(record.posts[0]).toEqual({ path: "/agents/nouva/tools", body: { tools: ["read"] } });
    expect(seen.alone).toEqual({ ticked: true, locked: false, why: null });
    expect(seen.again).toEqual(held);
  });

  test("an agent on a coding CLI holds its tool whatever is picked: ticked and locked, with that as why; another agent's is its own switch", async () => {
    expect(PRESETS.cliHolds).toEqual(["secret_save"]);
    const read = async (more: Record<string, unknown>, tools: string[]) => {
      answer({ "/status": { status: 200, body: on(tools, more) } });
      let seen = { ticked: false, locked: false, why: null as string | null };
      await renderPage("/agents/nouva/tools", async (host) => {
        await eventually(() => boxes(host).length === every.length, 3_000, "a box for each tool");
        seen = { ticked: box(host, "secret_save").checked, locked: box(host, "secret_save").disabled, why: host.querySelector('[data-tool-held-by="secret_save"]')?.textContent ?? null };
      });
      return seen;
    };
    const cli = { external: { cli: "claude-code", profile: "default", name: "Claude Code" } };
    const always = { ticked: true, locked: true, why: "Always on for an agent on a coding CLI." };
    expect(await read(cli, ["read"])).toEqual(always);
    // With `exec` on too it is the CLI that holds it: turning `exec` off would not take it away.
    expect(await read(cli, ["read", "exec"])).toEqual(always);
    expect(await read({}, ["read"])).toEqual({ ticked: false, locked: false, why: null });
  });

  test("a tool an update added since the list was last saved is marked new, and only that one", async () => {
    answer({ "/status": { status: 200, body: { ...STATUS, agents: STATUS.agents.map((agent) => (agent.id === "nouva" ? { ...agent, tools: ["read"], everyTool: false, newTools: ["work"] } : agent)) } } });
    let marked: string[] = [];
    let on: boolean | undefined;
    await renderPage("/agents/nouva/tools", async (host) => {
      await eventually(() => boxes(host).length === every.length, 3_000, "a box for each tool");
      const rows = [...host.querySelectorAll("fieldset label")].filter((label) => [...label.querySelectorAll("[data-tag]")].some((tag) => tag.textContent?.trim() === "New"));
      marked = rows.map((label) => label.querySelector(".font-mono")?.textContent ?? "");
      on = rows[0]?.querySelector<HTMLInputElement>("input")?.checked;
    });
    expect(marked).toEqual(["work"]);
    // New is not on: a list a person picked does not grow by itself.
    expect(on).toBe(false);
  });

  test("a Custom agent's switches start with what every agent held, and what the person unticks stays unticked", async () => {
    const custom = PRESETS.presets.find((preset) => preset.id === "custom")!.tools;
    expect([...custom].sort()).toEqual([...EIGHT].sort());
    const seen = { first: [] as string[], changed: [] as string[], after: [] as string[] };
    await renderPage("/agents", async (host) => {
      await eventually(() => [...host.querySelectorAll("button")].some((button) => button.textContent?.includes("New Agent")), 3_000, "the agents page");
      await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.includes("New Agent")) as HTMLElement).click());
      const radio = (label: string) => [...host.querySelectorAll<HTMLElement>('button[role="radio"]')].find((button) => button.textContent?.startsWith(label))!;
      await eventually(() => radio("Custom") !== undefined, 3_000, "the presets");
      // What the person picked: a tool another brings is ticked too, and locked (`agent_search`, with `ask_agent`).
      const ticked = () => boxes(host).filter((box) => box.checked && !box.disabled).map((box) => box.closest("label")?.textContent ?? "").sort();
      await act(async () => radio("Custom").click());
      await eventually(() => boxes(host).length > 0, 3_000, "the switches");
      seen.first = ticked();
      // The person changes the picks, goes to another preset and comes back: the picks are theirs, not the start's again.
      await act(async () => boxes(host).find((box) => box.closest("label")?.textContent === "mission")!.click());
      seen.changed = ticked();
      await act(async () => radio("Developer").click());
      await act(async () => radio("Custom").click());
      seen.after = ticked();
    });
    expect(seen.first).toEqual([...EIGHT].sort());
    // That press, and nothing else: the switches are a group, not one label that hands a press on to its first box.
    expect(seen.changed).toEqual(EIGHT.filter((name) => name !== "mission").sort());
    expect(seen.after).toEqual(seen.changed);
  });

  test("the New Agent form's switches are the same: what each tool does under it, and a tool another brings locked on with it", async () => {
    const seen = { lines: 0, before: [false, false], with: [false, false], why: "", after: [false, false], wordsPressed: false };
    await renderPage("/agents", async (host) => {
      await eventually(() => [...host.querySelectorAll("button")].some((button) => button.textContent?.includes("New Agent")), 3_000, "the agents page");
      await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.includes("New Agent")) as HTMLElement).click());
      const radio = (label: string) => [...host.querySelectorAll<HTMLElement>('button[role="radio"]')].find((button) => button.textContent?.startsWith(label))!;
      await eventually(() => radio("Custom") !== undefined, 3_000, "the presets");
      await act(async () => radio("Custom").click());
      await eventually(() => boxes(host).length > 0, 3_000, "the switches");
      const choice = () => [box(host, "ask_choice").checked, box(host, "ask_choice").disabled];
      seen.lines = host.querySelectorAll("[data-tool-line]").length;
      seen.before = choice();
      await act(async () => box(host, "send").click());
      seen.with = choice();
      seen.why = host.querySelector('[data-tool-held-by="ask_choice"]')?.textContent ?? "";
      await act(async () => box(host, "send").click());
      seen.after = choice();
      // A press on a tool's line is a press on words: it changes no switch.
      const picks = () => boxes(host).map((one) => one.checked).join("");
      const was = picks();
      await act(async () => host.querySelector<HTMLElement>('[data-tool-line="exec"]')!.click());
      await act(async () => host.querySelector<HTMLElement>("fieldset legend")!.click());
      seen.wordsPressed = picks() === was;
    });
    expect(seen.wordsPressed).toBe(true);
    expect(seen.lines).toBe(every.length);
    expect(seen.before).toEqual([false, false]);
    expect(seen.with).toEqual([true, true]);
    expect(seen.why).toBe("Comes with send: turn send off to take it away.");
    expect(seen.after).toEqual([false, false]);
  });

  test("on the form, an agent a coding CLI answers holds its tool whatever is picked; a press on the words of a field of choices keeps what was picked", async () => {
    // The accounts too, which the form asks for once a coding CLI is picked: unanswered, the harness's empty answer
    // has no list in it, and the page failed whenever that answer came before the next press.
    answer({
      "/external-clis": { status: 200, body: { clis: [{ id: "claude-code", name: "Claude Code", installed: true, install: "", experimental: false }] } },
      "/cli-accounts": { status: 200, body: { clis: [] } },
    });
    const seen = { model: [true, true], custom: false, stays: false, cli: [false, false], why: "", back: [true, true] };
    await renderPage("/agents", async (host) => {
      await eventually(() => [...host.querySelectorAll("button")].some((button) => button.textContent?.includes("New Agent")), 3_000, "the agents page");
      await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.includes("New Agent")) as HTMLElement).click());
      const radio = (label: string) => [...host.querySelectorAll<HTMLElement>('button[role="radio"]')].find((button) => button.textContent?.trim().startsWith(label))!;
      await eventually(() => radio("Custom") !== undefined && radio("Claude Code") !== undefined, 3_000, "the presets and the coding CLIs");
      await act(async () => radio("Custom").click());
      await eventually(() => boxes(host).length > 0, 3_000, "the switches");
      const secret = () => [box(host, "secret_save").checked, box(host, "secret_save").disabled];
      seen.model = secret();
      // A field's own words are words: a label there handed the press to its first choice, the first preset here.
      const words = (start: string) => [...host.querySelectorAll<HTMLElement>("span")].find((span) => span.textContent?.startsWith(start))!;
      await act(async () => words("Where it starts.").click());
      seen.custom = radio("Custom").getAttribute("aria-checked") === "true";
      await act(async () => radio("Claude Code").click());
      // And a model there, over the coding CLI just picked.
      await act(async () => words("A model through Nouride").click());
      seen.stays = radio("Claude Code").getAttribute("aria-checked") === "true";
      seen.cli = secret();
      seen.why = host.querySelector('[data-tool-held-by="secret_save"]')?.textContent ?? "";
      await act(async () => radio("A model").click());
      seen.back = secret();
    });
    expect(seen.model).toEqual([false, false]);
    expect(seen.custom).toBe(true);
    expect(seen.stays).toBe(true);
    expect(seen.cli).toEqual([true, true]);
    expect(seen.why).toBe("Always on for an agent on a coding CLI.");
    expect(seen.back).toEqual([false, false]);
  });
});
