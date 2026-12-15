/**
 * An artifact's Sources in the one side panel (`ArtifactSide`, `SourcesPanel`, `use-sources.ts`): the numbers on it are
 * the ones in `sources.json` and the data file, to the character, since the dashboard computes none; a file opened is
 * its first rows and the file's own count; a calculation opened is its `how` and outlines the figure it feeds; a
 * thing wrong is said in words and a file that is not there is no empty table; a page that names no sources counts
 * none; and on a phone the panel stands under the page with finger-sized targets and nothing that scrolls the page.
 *
 * happy-dom lays nothing out, so where the panel stands is read from the classes that put it there.
 */

import { afterEach, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import type { ArtifactSources } from "@nouride/wire";
import { answer, dom, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
afterEach(() => dom.happyDOM.setViewport({ width: 1024, height: 768 }));

const PAGE = "artifacts/report/index.html";
const SOURCES = `/artifacts/sources?agent=nova&path=${encodeURIComponent(PAGE)}`;
const ROWS = `/artifacts/sources/rows?agent=nova&path=${encodeURIComponent(PAGE)}&file=${encodeURIComponent("data/orders.csv")}`;
const ok = (body: unknown) => ({ status: 200, body });

const GOOD: ArtifactSources = {
  files: [
    { path: "data/orders.csv", rows: 612, columns: ["date", "receipt", "item", "qty", "price", "total"], bytes: 42_000, there: true },
    { path: "data/menu.json", rows: 4, columns: ["name", "price"], bytes: 300, there: true },
  ],
  calculations: [
    { id: "revenue", name: "Revenue", from: "data/orders.csv", rows: 612, result: "Rp 18.432.000", how: "SELECT SUM(total) FROM orders" },
    { id: "average", name: "Average per order", uses: ["revenue", "orders"], result: "Rp 30.118", how: "Revenue ÷ Orders\n= 18.432.000 ÷ 612\n= 30.117,6, rounded to Rp 30.118" },
    { id: "orders", name: "Orders", from: "data/orders.csv", rows: 612, result: "612", how: "SELECT COUNT(DISTINCT receipt) FROM orders" },
  ],
  problems: [],
};
const FIRST_ROWS = {
  columns: ["date", "receipt", "item", "qty", "price", "total"],
  rows: [["2026-12-01", "K-0001", "Kopi Susu Gula Aren", "2", "22.000", "44.000"], ["2026-12-01", "K-0001", "Croissant Mentega", "1", "21.000", "21.000"]],
  total: 612,
  shown: 2,
};

const one = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const words = (element: HTMLElement | null) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const tab = (start: string) => all('[role="tab"]').find((one) => words(one).startsWith(start))!;

/** A React element drawn in a query client of its own, and unmounted after `during`. */
async function mount(element: (client: unknown) => ReactElement, during: () => Promise<void>): Promise<void> {
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = dom.document.createElement("div");
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  root.render(createElement(QueryClientProvider, { client }, element(client)));
  try {
    await during();
  } finally {
    root.unmount();
    host.remove();
  }
}

async function panel(outlined: (string | null)[], during: () => Promise<void>): Promise<void> {
  const { SourcesPanel } = await import("@/commons/components/artifacts/SourcesPanel");
  await mount(
    () => createElement(SourcesPanel, { agentId: "nova", path: PAGE, onOutline: (id: string | null) => outlined.push(id), onClose: () => outlined.push("closed") }),
    during,
  );
}

test("the panel's numbers are the file's, to the character: results, rows used, rows, columns and size", async () => {
  answer({ [SOURCES]: ok(GOOD) });
  const seen = { tabs: "", revenue: "", average: "", files: "", orders: "", menu: "" };
  await panel([], async () => {
    await eventually(() => all("[data-source-calculation]").length === 3, 3_000, "the calculations");
    seen.tabs = all('[role="tab"]').map(words).join("|");
    seen.revenue = words(one('[data-source-calculation="revenue"]'));
    seen.average = words(one('[data-source-calculation="average"]'));
    tab("Files").click();
    await eventually(() => all("[data-source-file]").length === 2, 2_000, "the files");
    seen.orders = words(one('[data-source-file="data/orders.csv"]'));
    seen.menu = words(one('[data-source-file="data/menu.json"]'));
  });
  expect(seen.tabs).toBe("Files · 2|Calculations · 3");
  expect(seen.revenue).toBe("ƒRevenuefrom orders.csv · 612 rowsRp 18.432.000");
  expect(seen.average).toBe("ƒAverage per orderRevenue and OrdersRp 30.118");
  expect(seen.orders).toBe("CSVdata/orders.csv612 rows · 6 columns · 41 KB");
  expect(seen.menu).toBe("JSONdata/menu.json4 rows · 2 columns · 300 B");
});

test("a file opened is its first rows and the file's own count; a file with a count that differs says both", async () => {
  answer({ [SOURCES]: ok(GOOD), [ROWS]: ok(FIRST_ROWS) });
  const seen = { head: "", cells: "", note: "", expanded: "" };
  await panel([], async () => {
    await eventually(() => tab("Files") !== undefined, 3_000, "the tabs");
    tab("Files").click();
    await eventually(() => one('[data-source-file="data/orders.csv"] button') !== null, 2_000, "the file");
    (one('[data-source-file="data/orders.csv"] button') as HTMLButtonElement).click();
    await eventually(() => one("[data-source-rows-note]") !== null, 3_000, "its rows");
    seen.expanded = one('[data-source-file="data/orders.csv"] button')!.getAttribute("aria-expanded") ?? "";
    seen.head = all("th").map(words).join("|");
    seen.cells = all("tbody tr").map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent).join(",")).join(" / ");
    seen.note = words(one("[data-source-rows-note]"));
  });
  expect(seen.expanded).toBe("true");
  expect(seen.head).toBe("date|receipt|item|qty|price|total");
  expect(seen.cells).toBe("2026-12-01,K-0001,Kopi Susu Gula Aren,2,22.000,44.000 / 2026-12-01,K-0001,Croissant Mentega,1,21.000,21.000");
  expect(seen.note).toBe("The first 2 of 612 rows.");

  answer({ [SOURCES]: ok(GOOD), [ROWS]: ok({ ...FIRST_ROWS, total: 610, shown: 2 }) });
  await panel([], async () => {
    await eventually(() => tab("Files") !== undefined, 3_000, "the tabs");
    tab("Files").click();
    await eventually(() => one('[data-source-file="data/orders.csv"] button') !== null, 2_000, "the file");
    (one('[data-source-file="data/orders.csv"] button') as HTMLButtonElement).click();
    await eventually(() => one("[data-source-rows-note]") !== null, 3_000, "its rows");
    seen.note = words(one("[data-source-rows-note]"));
  });
  expect(seen.note).toBe("The first 2 of 610 rows. The list of sources says 612 rows.");
});

test("a calculation opened shows its how worked through and outlines its figure; another moves the outline; closed, it is taken off", async () => {
  answer({ [SOURCES]: ok(GOOD) });
  const outlined: (string | null)[] = [];
  const seen = { how: "", used: "", closed: true, afterTab: [] as (string | null)[] };
  await panel(outlined, async () => {
    await eventually(() => one('[data-source-calculation="average"] button') !== null, 3_000, "the calculations");
    (one('[data-source-calculation="average"] button') as HTMLButtonElement).click();
    await eventually(() => one("[data-source-how]") !== null, 2_000, "its how");
    seen.how = one("[data-source-how]")!.textContent ?? "";
    seen.used = words(one('[data-source-calculation="average"]'));
    (one('[data-source-calculation="revenue"] button') as HTMLButtonElement).click();
    await eventually(() => words(one("[data-source-how]")) === "SELECT SUM(total) FROM orders", 2_000, "the other's how");
    (one('[data-source-calculation="revenue"] button') as HTMLButtonElement).click();
    await eventually(() => one("[data-source-how]") === null, 2_000, "closed");
    seen.closed = one("[data-source-how]") === null;
    (one('[data-source-calculation="orders"] button') as HTMLButtonElement).click();
    await eventually(() => one("[data-source-how]") !== null, 2_000, "a third");
    tab("Files").click();
    await eventually(() => one("[data-source-calculation]") === null, 2_000, "the files tab");
    seen.afterTab = [...outlined];
  });
  expect(seen.how).toBe("Revenue ÷ Orders\n= 18.432.000 ÷ 612\n= 30.117,6, rounded to Rp 30.118");
  expect(seen.used).toContain("From: Revenue and Orders");
  expect(seen.closed).toBe(true);
  expect(seen.afterTab).toEqual(["average", "revenue", null, "orders", null]);
});

test("leaving the panel with a figure outlined takes the outline off", async () => {
  answer({ [SOURCES]: ok(GOOD) });
  const outlined: (string | null)[] = [];
  await panel(outlined, async () => {
    await eventually(() => one('[data-source-calculation="revenue"] button') !== null, 3_000, "the calculations");
    (one('[data-source-calculation="revenue"] button') as HTMLButtonElement).click();
    await eventually(() => outlined.length === 1, 2_000, "outlined");
  });
  expect(outlined).toEqual(["revenue", null]);
});

test("a thing wrong is said at the top in words; a file that is not there is said and has no table to open", async () => {
  const wrong: ArtifactSources = {
    files: [{ path: "data/gone.csv", rows: 5, columns: ["a"], bytes: 0, there: false }],
    calculations: [],
    problems: ["data/gone.csv is named, but it is not in the artifact's folder.", "The calculation x uses y, which is not one of the calculations."],
  };
  answer({ [SOURCES]: ok(wrong) });
  const seen = { problems: "", file: "", buttons: -1, list: 0, empty: "" };
  await panel([], async () => {
    await eventually(() => one("[data-source-problems]") !== null, 3_000, "the problems");
    seen.problems = words(one("[data-source-problems]"));
    seen.list = all("[data-source-problems] li").length;
    seen.empty = words(one('[data-source-file], p[class*="text-base-content"]'));
    tab("Files").click();
    await eventually(() => one("[data-source-file]") !== null, 2_000, "the file");
    seen.file = words(one("[data-source-file]"));
    seen.buttons = all("[data-source-file] button").length;
  });
  expect(seen.problems).toBe("2 things are wrong in the list of sourcesdata/gone.csv is named, but it is not in the artifact's folder.The calculation x uses y, which is not one of the calculations.");
  expect(seen.list).toBe(2);
  expect(seen.file).toBe("CSVdata/gone.csvNamed in the list of sources, but not in the folder");
  expect(seen.buttons).toBe(0);
});

test("a page that names no sources: the panel says so, and the hook counts none and says it is not there", async () => {
  answer({ [SOURCES]: { status: 404, body: { error: "x", plain: "This artifact names no sources." } } });
  const { useSources } = await import("@/commons/components/artifacts/use-sources");
  const Probe = () => {
    const sources = useSources("nova", PAGE);
    return createElement("p", { "data-probe": "" }, `${sources.loading ? "loading" : "read"} ${sources.count} ${sources.present} ${sources.problems.length}`);
  };
  const seen = { probe: "", panel: "" };
  await mount(() => createElement(Probe), async () => {
    await eventually(() => words(one("[data-probe]")).startsWith("read"), 3_000, "the hook");
    seen.probe = words(one("[data-probe]"));
  });
  await panel([], async () => {
    await eventually(() => words(one("[data-artifact-side]")).includes("names no sources"), 3_000, "the line");
    seen.panel = words(one("[data-artifact-side]"));
    expect(all('[role="tab"]')).toHaveLength(0);
    // Nothing named is not a failure to read: nothing is raised for it.
    expect(all('[role="alert"]')).toHaveLength(0);
  });
  expect(seen.probe).toBe("read 0 false 0");
  expect(seen.panel).toContain("This artifact names no sources.");
});

test("the hook's count is the number of data files; a sources.json that is wrong is present though it counts none", async () => {
  const { useSources } = await import("@/commons/components/artifacts/use-sources");
  const Probe = () => {
    const sources = useSources("nova", PAGE);
    return createElement("p", { "data-probe": "" }, `${sources.loading ? "loading" : "read"} ${sources.count} ${sources.present} ${sources.problems.length}`);
  };
  const seen: string[] = [];
  answer({ [SOURCES]: ok(GOOD) });
  await mount(() => createElement(Probe), async () => {
    await eventually(() => words(one("[data-probe]")).startsWith("read"), 3_000, "the hook");
    seen.push(words(one("[data-probe]")));
  });
  answer({ [SOURCES]: ok({ files: [], calculations: [], problems: ["sources.json is not valid JSON."] }) });
  await mount(() => createElement(Probe), async () => {
    await eventually(() => words(one("[data-probe]")).startsWith("read"), 3_000, "the hook");
    seen.push(words(one("[data-probe]")));
  });
  expect(seen).toEqual(["read 2 true 0", "read 0 true 1"]);
});

test("a failure to read is said, not drawn as a page with no sources", async () => {
  answer({ [SOURCES]: { status: 500, body: { error: "boom", plain: "The sources could not be read just now." } } });
  const seen = { text: "" };
  await panel([], async () => {
    await eventually(() => one('[role="alert"]') !== null, 3_000, "the failure");
    seen.text = words(one("[data-artifact-side]"));
  });
  expect(seen.text).toContain("The sources could not be read just now.");
  expect(seen.text).not.toContain("names no sources");
});

test("the close button closes the panel it heads", async () => {
  answer({ [SOURCES]: ok(GOOD) });
  const outlined: (string | null)[] = [];
  await panel(outlined, async () => {
    await eventually(() => one("[data-artifact-side-close]") !== null, 3_000, "the close button");
    expect(one("[data-artifact-side-close]")!.getAttribute("aria-label")).toBe("Close Sources");
    (one("[data-artifact-side-close]") as HTMLButtonElement).click();
  });
  expect(outlined).toEqual(["closed"]);
});

test("a phone: the panel is a block under the page that scrolls inside itself, every target a finger's size, nothing to scroll the page sideways", async () => {
  dom.happyDOM.setViewport({ width: 390, height: 844 });
  answer({ [SOURCES]: ok(GOOD), [ROWS]: ok(FIRST_ROWS) });
  const seen = { side: "", close: "", tabs: "", rows: [] as string[], table: "", opened: false };
  await panel([], async () => {
    await eventually(() => one("[data-source-calculation]") !== null, 3_000, "the panel");
    seen.side = one("[data-artifact-side]")!.className;
    seen.close = one("[data-artifact-side-close]")!.className;
    seen.tabs = all('[role="tab"]').map((element) => element.className).join(" ");
    seen.rows = all("[data-source-calculation] button").map((element) => element.className);
    tab("Files").click();
    await eventually(() => one('[data-source-file="data/orders.csv"] button') !== null, 2_000, "the file");
    (one('[data-source-file="data/orders.csv"] button') as HTMLButtonElement).click();
    await eventually(() => one("table") !== null, 3_000, "the table");
    seen.table = one("table")!.parentElement!.className;
  });
  // Under the page below a laptop's width (the column's width and left edge are `lg:` only), held to 60% of the screen.
  expect(seen.side).toContain("max-lg:max-h-[60dvh]");
  expect(seen.side).toContain("lg:w-[26rem]");
  expect(seen.side).toContain("lg:border-l");
  expect(seen.side).not.toMatch(/(^| )w-\[/);
  expect(seen.close).toContain("max-sm:size-11");
  expect(seen.tabs).toContain("min-h-11");
  for (const row of seen.rows) expect(row).toContain("min-h-14");
  // A wide table scrolls in its own box, never the page.
  expect(seen.table).toContain("overflow-x-auto");
});
