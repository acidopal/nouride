/**
 * `ModelEffort`, the one control a model and its effort are picked with: a field that suggests and takes any name
 * typed, and the levels as chips under it. Mounted on its own, so what it does is its own and not a page's: the first
 * chip is the way back in the place's own words, a level picked that the list does not hold is still shown as picked,
 * a level its coding app does not offer is dimmed and said so, and a place with no effort to set draws no chips.
 */

import { expect, test } from "bun:test";
import { type, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

interface Drawn {
  effort?: string | null;
  levels?: string[];
  follow?: string;
  disabled?: boolean;
  dimmed?: string;
  now?: string;
  under?: boolean;
}

/** The control on a page of its own; what it was told, in order. React is imported once the harness has its window. */
async function mounted(first: Drawn = {}) {
  const { createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ModelEffort } = await import("@/commons/components/models/ModelEffort");
  const told: { model?: string; effort?: string; picked?: string }[] = [];
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const state = { model: "sonnet", effort: first.effort === undefined ? "" : first.effort };
  const draw = () =>
    root.render(
      createElement(ModelEffort, {
        label: "Stronger model, for hard jobs",
        hint: "Hard work that has to be right.",
        effortLabel: "Stronger model's effort",
        disabled: first.disabled === true,
        model: {
          value: state.model,
          options: ["sonnet", "opus"],
          placeholder: "its own model",
          onChange: (model: string) => {
            told.push({ model });
            state.model = model;
            draw();
          },
          onPick: (picked: string) => void told.push({ picked }),
        },
        ...(state.effort === null
          ? {}
          : {
              effort: {
                value: state.effort,
                levels: first.levels ?? ["low", "medium", "high"],
                follow: first.follow ?? "Same as Effort",
                hint: "How long it thinks.",
                onChange: (effort: string) => {
                  told.push({ effort });
                  state.effort = effort;
                  draw();
                },
                note: (level: string) => (level === first.dimmed ? { title: "Not offered for its model", dim: true } : level === first.now ? { title: "On this now", now: true } : undefined),
              },
            }),
        ...(first.under ? { under: createElement("p", { "data-under": "" }, "Back to its own") } : {}),
      }),
    );
  draw();
  await eventually(() => host.querySelector('input[role="combobox"]') !== null, 2_000, "the model's field");
  const chips = () => [...host.querySelectorAll<HTMLButtonElement>('[data-effort-chips="Stronger model\'s effort"] [role="radio"]')];
  return {
    told,
    host,
    chips,
    words: () => chips().map((chip) => chip.textContent?.trim() ?? ""),
    checked: () => chips().filter((chip) => chip.getAttribute("aria-checked") === "true").map((chip) => chip.textContent?.trim() ?? ""),
    chip: (words: string) => chips().find((chip) => chip.textContent?.trim() === words)!,
    field: () => host.querySelector('input[role="combobox"]') as HTMLInputElement,
    done: () => {
      root.unmount();
      host.remove();
    },
  };
}

test("the way back is the first chip, in the place's own words, and checked while no level is picked", async () => {
  const drawn = await mounted();
  expect(drawn.words()).toEqual(["Same as Effort", "low", "medium", "high"]);
  expect(drawn.checked()).toEqual(["Same as Effort"]);
  // The group is named for what it sets, so a page with three of them reads each apart.
  const group = drawn.host.querySelector('[role="radiogroup"]')!;
  expect(drawn.host.ownerDocument.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Stronger model's effort");
  drawn.done();
});

test("a press on a level tells it; a press on the first chip tells the empty level, which is none of its own", async () => {
  const drawn = await mounted();
  drawn.chip("high").click();
  await eventually(() => drawn.checked()[0] === "high", 2_000, "the level picked");
  drawn.chip("Same as Effort").click();
  await eventually(() => drawn.checked()[0] === "Same as Effort", 2_000, "the way back");
  expect(drawn.told).toEqual([{ effort: "high" }, { effort: "" }]);
  drawn.done();
});

test("a level kept that the list does not hold is still shown, as the one picked", async () => {
  // A level its coding app named itself and no longer lists: left out, nothing was checked and the pick looked lost.
  const drawn = await mounted({ effort: "ultra" });
  expect(drawn.words()).toEqual(["Same as Effort", "low", "medium", "high", "ultra"]);
  expect(drawn.checked()).toEqual(["ultra"]);
  drawn.done();
});

test("a level that is not offered is dimmed and says why, and the one in force is marked", async () => {
  const drawn = await mounted({ dimmed: "high", now: "medium" });
  expect(drawn.chip("high").className).toContain("opacity-60");
  expect(drawn.chip("high").title).toBe("Not offered for its model");
  // Marked with a dot after its name, and named in its title.
  const marked = drawn.chips().find((chip) => chip.title === "On this now")!;
  expect(marked.textContent?.trim()).toBe("medium ·");
  expect(drawn.chip("low").className).not.toContain("opacity-60");
  drawn.done();
});

test("the model's field takes what is typed as its answer, and says so on every keystroke", async () => {
  const drawn = await mounted();
  expect(drawn.field().value).toBe("sonnet");
  expect(drawn.field().placeholder).toBe("its own model");
  type(drawn.field(), "a-name-typed");
  await eventually(() => drawn.told.length > 0, 2_000, "what was typed");
  expect(drawn.told.at(-1)).toEqual({ model: "a-name-typed" });
  drawn.done();
});

test("a place with no effort to set draws no chips, and what belongs to the model alone is drawn under its field", async () => {
  const none = await mounted({ effort: null, under: true });
  expect(none.host.querySelector("[data-effort-chips]")).toBeNull();
  expect(none.host.querySelector("[data-under]")?.textContent).toBe("Back to its own");
  none.done();
  // With chips, it stands between the field and them: the way back of the model, not of the effort.
  const both = await mounted({ under: true });
  const order = [...both.host.querySelectorAll('input[role="combobox"], [data-under], [data-effort-chips]')].map((part) => (part.matches("input") ? "field" : part.hasAttribute("data-under") ? "under" : "chips"));
  expect(order).toEqual(["field", "under", "chips"]);
  both.done();
});

test("disabled, neither the field nor a chip can be changed", async () => {
  const drawn = await mounted({ disabled: true });
  expect(drawn.field().disabled).toBe(true);
  expect(drawn.chips().every((chip) => chip.disabled)).toBe(true);
  drawn.done();
});
