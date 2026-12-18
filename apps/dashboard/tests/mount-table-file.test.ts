/**
 * A CSV or a TSV is a table wherever the dashboard draws one (`files/table.ts`, `files/TableShown.tsx`): a file open
 * beside the chat, a page of an artifact, the preview page and Files. The parser reads quoted fields with the
 * separator and line breaks inside them, and the separator from the first line; the table keeps its header in view,
 * numbers its rows, scrolls sideways in its own box, filters, shows the file as written on a press, and draws no more
 * than its first thousand rows. A file that is not a table is shown as its text.
 */

import { describe, expect, test } from "bun:test";
import type { ChatTurn } from "@nouride/wire";
import { ROWS_DRAWN, isTableFile, separatorOf, tableOf } from "@/commons/lib/files/table";
import { answer, dom, renderPage, type, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const page = () => dom.document as unknown as Document;
const cells = (row: Element) => [...row.children].map((cell) => cell.textContent ?? "");
const rowsOf = (host: ParentNode) => [...host.querySelectorAll("tbody tr[data-table-row]")].map(cells);
const SALES = "kota,produk,terjual\nBandung,Kopi susu,120\nJakarta,Teh tarik,85\nMedan,Kopi hitam,40\n";

describe("the parser", () => {
  test("reads quoted fields: the separator, a line break and a doubled quote inside them; a line's end of either kind; a mark before the first byte", () => {
    expect(tableOf('nama,catatan\n"Ani, S.","bilang ""halo"""\n"dua\nbaris",x\n')).toEqual({ columns: ["nama", "catatan"], rows: [["Ani, S.", 'bilang "halo"'], ["dua\nbaris", "x"]] });
    expect(tableOf("﻿a,b\r\n1,2\r\n\r\n3,4")).toEqual({ columns: ["a", "b"], rows: [["1", "2"], ["3", "4"]] });
    // A quote inside a field that did not begin with one is the field's own character.
    expect(tableOf('ukuran,nama\n5" pipa,besi\n')?.rows).toEqual([['5" pipa', "besi"]]);
    // An empty field is a field, also the last of its row.
    expect(tableOf("a,b,c\n1,,\n,,3\n,,\n")?.rows).toEqual([["1", "", ""], ["", "", "3"], ["", "", ""]]);
  });

  test("the separator is read from the first line, outside its quotes: a comma, a semicolon, a tab", () => {
    expect([separatorOf("a,b,c\n1;2;3;4;5"), separatorOf("nama;harga\nKopi;12,5"), separatorOf("a\tb\n1\t2"), separatorOf('"a,b,c";d\n1;2'), separatorOf("satu kolom\nx")]).toEqual([",", ";", "\t", ";", ","]);
    expect(tableOf("nama;harga\nKopi;12,5\nTeh, manis;8\n")).toEqual({ columns: ["nama", "harga"], rows: [["Kopi", "12,5"], ["Teh, manis", "8"]] });
    expect(tableOf("a\tb\n1, 2\t3\n")).toEqual({ columns: ["a", "b"], rows: [["1, 2", "3"]] });
  });

  test("a file that is not a table is not made into one: a row longer than the header's, a quote left open, nothing at all", () => {
    expect(tableOf("catatan rapat\nhadir: Ani, Budi, Citra\n")).toBeNull();
    expect(tableOf("a,b\n1,2,3\n")).toBeNull();
    expect(tableOf('a,b\n1,"dua\n3,4\n')).toBeNull();
    expect(tableOf("")).toBeNull();
    // A row that stops short of the header is a row whose last fields are empty.
    expect(tableOf("a,b,c\n1\n1,2\n")?.rows).toEqual([["1", "", ""], ["1", "2", ""]]);
    expect(tableOf("a,b\n")).toEqual({ columns: ["a", "b"], rows: [] });
  });

  test("the beginning of a longer file: the row its end breaks off is left out, and is no fault of the file's", () => {
    expect(tableOf("a,b\n1,2\n3,", true)).toEqual({ columns: ["a", "b"], rows: [["1", "2"]] });
    expect(tableOf('a,b\n1,2\n3,"belum sele', true)).toEqual({ columns: ["a", "b"], rows: [["1", "2"]] });
    expect(tableOf("a,b\n1,2\n", true)?.rows).toEqual([["1", "2"]]);
    // The whole of a file: its last row needs no line end.
    expect(tableOf("a,b\n1,2\n3,4")?.rows).toEqual([["1", "2"], ["3", "4"]]);
  });

  test("a table file is one by its name", () => {
    expect([isTableFile("a.csv"), isTableFile("DATA.TSV"), isTableFile("a.csv.txt"), isTableFile("csv"), isTableFile("a.xlsx")]).toEqual([true, true, false, false, false]);
  });
});

describe("the table", () => {
  /** The table alone, as a component, over `text`. */
  async function shown(text: string, more: Record<string, unknown>, then: (host: HTMLElement) => Promise<void>): Promise<void> {
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { TableShown } = await import("@/commons/components/files/TableShown");
    const host = page().createElement("div") as unknown as HTMLElement;
    page().body.appendChild(host);
    const root = createRoot(host);
    try {
      root.render(React.createElement(TableShown, { text, ...more }));
      await eventually(() => host.querySelector("[data-table-shown]") !== null, 2_000, "the table");
      await then(host);
    } finally {
      root.unmount();
      host.remove();
    }
  }
  const keep = () => null;

  test("its first row is a header that stays in view, each row has its number, and it scrolls in its own box without squeezing a column", async () => {
    await shown(SALES, {}, async (host) => {
      expect([...host.querySelectorAll("thead th")].map((cell) => cell.textContent)).toEqual(["", "kota", "produk", "terjual"]);
      expect(rowsOf(host)).toEqual([["1", "Bandung", "Kopi susu", "120"], ["2", "Jakarta", "Teh tarik", "85"], ["3", "Medan", "Kopi hitam", "40"]]);
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("3 rows");
      const table = host.querySelector("table")!.className.split(" ");
      // daisyUI's own table, its header rows pinned; as wide as its columns need, never narrower than its box.
      expect(table).toEqual(expect.arrayContaining(["table", "table-pin-rows", "w-max", "min-w-full"]));
      const box = host.querySelector("[data-table-box]")!.className.split(" ");
      expect(box).toEqual(expect.arrayContaining(["overflow-auto", "max-h-[75dvh]"]));
      expect(host.querySelector("tbody td:nth-child(2)")!.className.split(" ")).toContain("truncate");
      expect(host.querySelector("tbody td")!.className.split(" ")).toEqual(expect.arrayContaining(["sticky", "left-0"]));
    });
    // In a column of a fixed height the box takes what is left of it.
    await shown(SALES, { fill: true }, async (host) => {
      expect(host.querySelector("[data-table-box]")!.className.split(" ")).toEqual(expect.arrayContaining(["overflow-auto", "min-h-0", "flex-1"]));
      expect(host.querySelector("[data-table-box]")!.className).not.toContain("max-h-");
    });
  });

  test("the field filters the rows by any of their cells, whatever the case, and a row keeps its number in the file", async () => {
    await shown(SALES, {}, async (host) => {
      const field = host.querySelector('input[type="search"]') as HTMLInputElement;
      type(field, "KOPI");
      await eventually(() => rowsOf(host).length === 2, 2_000, "the rows that hold it");
      expect(rowsOf(host)).toEqual([["1", "Bandung", "Kopi susu", "120"], ["3", "Medan", "Kopi hitam", "40"]]);
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("2 of 3 rows");
      type(field, "surabaya");
      await eventually(() => host.querySelector("[data-table-none]") !== null, 2_000, "no row");
      expect(host.querySelector("[data-table-none]")!.textContent).toBe("No row holds “surabaya”.");
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("0 of 3 rows");
    });
  });

  test("Table | Text: the file as it is written on a press, and the table again", async () => {
    await shown(SALES, {}, async (host) => {
      const as = (which: string) => host.querySelector(`[data-table-as="${which}"]`) as HTMLButtonElement;
      expect([as("table").getAttribute("aria-pressed"), as("text").getAttribute("aria-pressed")]).toEqual(["true", "false"]);
      as("text").click();
      await eventually(() => host.querySelector("table") === null, 2_000, "the text");
      expect(host.querySelector("pre")!.textContent).toContain("Jakarta,Teh tarik,85");
      expect(host.querySelector("[data-table-shown]")!.getAttribute("data-table-shown")).toBe("text");
      // The filter is the table's.
      expect(host.querySelector('input[type="search"]')).toBeNull();
      expect([as("table").getAttribute("aria-pressed"), as("text").getAttribute("aria-pressed")]).toEqual(["false", "true"]);
      as("table").click();
      await eventually(() => host.querySelector("table") !== null, 2_000, "the table again");
      expect(rowsOf(host).length).toBe(3);
    });
  });

  test("at most the first thousand rows are drawn, with how many there are and the way to download the rest; a filter looks through all of them", async () => {
    const long = `no,nama\n${Array.from({ length: 1_200 }, (_, index) => `${index + 1},baris ${index + 1}`).join("\n")}\n`;

    const React = await import("react");
    await shown(long, { keep: () => React.createElement("a", { "data-keep-rest": "" }, "Download") }, async (host) => {
      expect(ROWS_DRAWN).toBe(1_000);
      expect(rowsOf(host).length).toBe(1_000);
      expect(rowsOf(host).at(-1)).toEqual(["1000", "1000", "baris 1000"]);
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("1,000 of 1,200 rows");
      expect(host.querySelector("[data-keep-rest]")).not.toBeNull();
      // Row 1,150 is past what is drawn, and found.
      type(host.querySelector('input[type="search"]') as HTMLInputElement, "baris 115");
      await eventually(() => rowsOf(host).length === 11, 2_000, "the rows that hold it");
      expect(rowsOf(host).at(-1)).toEqual(["1159", "1159", "baris 1159"]);
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("11 of 1,200 rows");
      expect(host.querySelector("[data-keep-rest]")).toBeNull();
      type(host.querySelector('input[type="search"]') as HTMLInputElement, "baris");
      await eventually(() => rowsOf(host).length === 1_000, 2_000, "every row again");
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("1,000 of 1,200 matching rows");
    });
    // A thousand rows exactly are all drawn: nothing is left to download for.
    const exact = `no\n${Array.from({ length: 1_000 }, (_, index) => index + 1).join("\n")}\n`;
    await shown(exact, { keep: () => React.createElement("a", { "data-keep-rest": "" }, "Download") }, async (host) => {
      expect(rowsOf(host).length).toBe(1_000);
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("1,000 rows");
      expect(host.querySelector("[data-keep-rest]")).toBeNull();
    });
  });

  test("a file that does not read as a table is its text, and says so; one with a header alone is a table with no rows", async () => {
    const notes = "catatan rapat\nhadir: Ani, Budi, Citra\n";
    await shown(notes, { keep }, async (host) => {
      expect(host.querySelector("[data-table-shown]")!.getAttribute("data-table-shown")).toBe("text");
      expect(host.querySelector("[data-table-not]")!.textContent).toContain("does not read as a table");
      expect(host.querySelector("pre")!.textContent).toContain("hadir: Ani, Budi, Citra");
      expect(host.querySelector("table")).toBeNull();
      expect(host.querySelector("[data-table-as]")).toBeNull();
    });
    await shown("kota,produk\n", { keep }, async (host) => {
      expect(host.querySelector("[data-table-none]")!.textContent).toBe("This table has no rows.");
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("0 rows");
    });
  });

  test("the beginning of a longer file is a table of the rows that are whole", async () => {
    await shown("a,b\n1,2\n3,", { cut: true }, async (host) => {
      expect(rowsOf(host)).toEqual([["1", "1", "2"]]);
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("1 row");
    });
  });
});

describe("where it is drawn", () => {
  const transcript = WIRE["/sessions/ses_1/turns"] as { turns: ChatTurn[] } & Record<string, unknown>;
  const one = (selector: string) => page().querySelector(selector) as HTMLElement | null;
  const text = (selector: string) => (one(selector)?.textContent ?? "").replace(/\s+/g, " ").trim();

  test("a CSV an agent sent, open beside the chat: a table that fills the pane, and its bar calls it one", async () => {
    const at = Date.now() - 60_000;
    const turn: ChatTurn = { ...transcript.turns[0]!, id: "turn_t1", startedAt: at, endedAt: at, steps: [], attachments: [{ name: "penjualan.csv", mimeType: "text/csv", kind: "document", bytes: SALES.length, direction: "out", url: "turns/turn_t1/files/0" }] };
    answer({
      "/chat/choices?session=ses_1": ok({ model: { own: "gemini-3.8-flash" }, effort: { own: "low" }, efforts: ["low"] }),
      "/chat/models": ok({ models: [] }),
      "/sessions/ses_1/turns": ok({ ...transcript, turns: [turn] }),
      "/sessions/ses_1/live": ok({ ...(WIRE["/sessions/ses_1/live"] as Record<string, unknown>), turn: null }),
      "/sessions/ses_1/turns/turn_t1/files/0": { status: 200, body: SALES, type: "text/csv" },
    });
    const seen = { open: "", line: "", rows: 0, box: "", shown: "" };
    await renderPage("/chat/ses_1", async (_host, app) => {
      await eventually(() => one("[data-file-open]") !== null, 4_000, "the file in the chat");
      seen.open = one("[data-file-open]")!.getAttribute("title") ?? "";
      one("[data-file-open]")!.click();
      await eventually(() => app.search().pane === "file:turn_t1/0" && one("[data-file-pane] table") !== null, 4_000, "the table beside the chat");
      seen.line = text("[data-pane-line]");
      seen.rows = rowsOf(one("[data-file-pane]")!).length;
      seen.box = one("[data-file-pane] [data-table-box]")!.className;
      seen.shown = one("[data-file-shown]")!.className;
    });
    expect(seen.open).toBe("Open penjualan.csv");
    expect(seen.line).toBe(`Table · ${SALES.length} B · Nouva · 1 min ago`);
    expect(seen.rows).toBe(3);
    expect(seen.box.split(" ")).toEqual(expect.arrayContaining(["min-h-0", "flex-1", "overflow-auto"]));
    // The pane's body is a column the table fills: it is the table's box that scrolls, so its header stays.
    expect(seen.shown.split(" ")).toEqual(expect.arrayContaining(["flex", "flex-col", "min-h-0"]));
    expect(seen.shown).not.toContain("overflow-auto");
  });

  test("a page of an artifact that is a TSV: a table from the page's own text, with Share and Download and no Edit", async () => {
    const path = "artifacts/toko/stok.tsv";
    answer({
      "/artifacts/check": ok({ ok: true, textElements: 0, findings: [], note: "0", plain: "" }),
      "/sessions/ses_1/live": ok({ turn: null, jobs: [] }),
      "/artifacts/about": ok({ ok: true, title: null, kind: "table", bytes: 64, pages: [{ path: "artifacts/toko/index.html", kind: "html" }, { path, kind: "table" }], sha256: "aaa", picture: null }),
      "/artifacts/text": ok({ ok: true, text: "barang\tstok\nGula\t12\nKopi, bubuk\t7\n", sha256: "s1", masked: false }),
    });
    const seen = { columns: [] as (string | null)[], rows: [] as string[][], modes: true, download: false, share: false, pager: "", fills: false };
    await renderPage(`/chat/ses_1?pane=artifact:nouva/${path}`, async () => {
      await eventually(() => one('[data-artifact-words="table"] table') !== null, 4_000, "the page drawn as a table");
      seen.columns = [...page().querySelectorAll('[data-artifact-words="table"] thead th')].map((cell) => cell.textContent);
      seen.rows = rowsOf(one('[data-artifact-words="table"]')!);
      seen.modes = one("[data-pane-bar] [data-modes]") !== null;
      seen.download = one("[data-pane-bar] [data-artifact-download]") !== null;
      seen.share = one("[data-pane-bar] [data-share]") !== null;
      seen.pager = text("[data-pane-at]");
      seen.fills = one('[data-artifact-words="table"] [data-table-box]')!.className.split(" ").includes("flex-1");
    });
    expect(seen).toEqual({ columns: ["", "barang", "stok"], rows: [["1", "Gula", "12"], ["2", "Kopi, bubuk", "7"]], modes: false, download: true, share: true, pager: "2 / 2", fills: true });
  });

  test("the preview page and Files draw the same table; a file of another name with the same words stays text", async () => {
    const FILE = "/api/control/sessions/ses_1/turns/turn_1/files/0";
    answer({ "/sessions/ses_1/turns/turn_1/files/0": { status: 200, body: SALES, type: "text/csv" } });
    await renderPage(`/view?${new URLSearchParams({ src: FILE, name: "penjualan.csv" })}`, async (host) => {
      await eventually(() => host.querySelector("table") !== null, 3_000, "the preview's table");
      expect(rowsOf(host).length).toBe(3);
      expect(host.querySelector("[data-table-box]")!.className).toContain("max-h-[75dvh]");
    });
    await renderPage(`/view?${new URLSearchParams({ src: FILE, name: "penjualan.txt" })}`, async (host) => {
      await eventually(() => host.querySelector("pre") !== null, 3_000, "the preview's text");
      expect(host.querySelector("table")).toBeNull();
      expect(host.querySelector("pre")!.textContent).toContain("Bandung,Kopi susu,120");
    });
    // A file longer than what the preview reads: the row the cut breaks off is not drawn as one.
    const ROW = 64;
    const long = `no,isi\n${Array.from({ length: 7_000 }, (_, index) => `${String(index + 1).padStart(6, "0")},${"x".repeat(ROW - 8)}`).join("\n")}\n`;
    answer({ "/sessions/ses_1/turns/turn_1/files/0": { status: 200, body: long, type: "text/csv" } });
    await renderPage(`/view?${new URLSearchParams({ src: FILE, name: "panjang.csv" })}`, async (host) => {
      await eventually(() => host.querySelector("table") !== null, 5_000, "the long file's table");
      expect(host.querySelector("[data-file-cut]")).not.toBeNull();
      expect(host.querySelector("[data-table-count]")!.textContent).toBe(`1,000 of ${Math.floor((400 * 1024 - 7) / ROW).toLocaleString("en")} rows`);
      expect(host.querySelector("[data-table-box]")!.parentElement!.querySelector("a[data-keep]")).not.toBeNull();
    });
    const entry = { name: "penjualan.csv", path: "workspace/penjualan.csv", kind: "file", sizeBytes: SALES.length, modifiedAt: Date.now() - 60_000, removable: true };
    answer({
      "/system/files?path=workspace/penjualan.csv": ok({ path: entry.path, entries: [], more: 0, leftOut: false, file: entry }),
      "/system/files/read?path=workspace/penjualan.csv": ok({ entry, kind: "text", text: SALES, truncated: false, masked: false }),
    });
    await renderPage("/files?path=workspace/penjualan.csv", async (host) => {
      await eventually(() => host.querySelector("table") !== null, 5_000, "the table in Files");
      expect(rowsOf(host)).toEqual([["1", "Bandung", "Kopi susu", "120"], ["2", "Jakarta", "Teh tarik", "85"], ["3", "Medan", "Kopi hitam", "40"]]);
      (host.querySelector('[data-table-as="text"]') as HTMLButtonElement).click();
      await eventually(() => host.querySelector("table") === null, 2_000, "its text");
      expect(host.querySelector("pre")!.textContent).toContain("Medan,Kopi hitam,40");
    });
    // What Files read of a longer file, with a credential hidden in it: whole rows only, and no copy of it offered.
    const many = `no,kunci\n${Array.from({ length: 1_001 }, (_, index) => `${index + 1},•••`).join("\n")}\n1002,bel`;
    answer({
      "/system/files?path=workspace/penjualan.csv": ok({ path: entry.path, entries: [], more: 0, leftOut: false, file: entry }),
      "/system/files/read?path=workspace/penjualan.csv": ok({ entry, kind: "text", text: many, truncated: true, masked: true }),
    });
    await renderPage("/files?path=workspace/penjualan.csv", async (host) => {
      await eventually(() => host.querySelector("table") !== null, 5_000, "the long table in Files");
      expect(host.querySelector("[data-table-count]")!.textContent).toBe("1,000 of 1,001 rows");
      expect([...host.querySelectorAll("button, a")].filter((press) => (press.textContent ?? "").includes("Download")).length).toBe(0);
    });
  });
});
