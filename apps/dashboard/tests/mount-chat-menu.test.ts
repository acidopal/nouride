/**
 * The side menu folded to its icons, from a laptop's width up. A person folds or expands it on any page, and the choice
 * is kept in this browser. Chats and an automation's canvas fold it by themselves, for the width its names take: an
 * expand there is that visit's, and leaves what is kept as it was.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { foldPlace } from "../src/commons/lib/side-menu-fold.ts";
import { dom, renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const KEPT = "nouride-menu-folded";
const expandButton = (host: HTMLElement) => host.querySelector<HTMLElement>('button[aria-label="Expand the menu"]');
const foldButton = (host: HTMLElement) => host.querySelector<HTMLElement>('button[aria-label="Fold the menu to icons"]');
const folded = (host: HTMLElement) => expandButton(host) !== null;
/** Either menu drawn: the page is past its loading. */
const menuDrawn = (host: HTMLElement) => eventually(() => expandButton(host) !== null || foldButton(host) !== null, 4_000, "the menu");
const foldedAt = async (path: string) => {
  let seen = false;
  await renderPage(path, async (host) => {
    await menuDrawn(host);
    seen = folded(host);
  });
  return seen;
};
/** A page opened from the menu, folded or not, as a person does. */
const go = async (host: HTMLElement, app: { location: () => string }, to: string) => {
  host.querySelector<HTMLElement>(`[aria-label="Menu"] a[href="/dashboard${to}"]`)!.click();
  await eventually(() => app.location() === to, 3_000, `the page at ${to}`);
};

afterEach(() => {
  for (const key of [KEPT, "nouride-chat-menu-open", "nouride-automation-menu-open"]) dom.localStorage.removeItem(key);
});

describe("the side menu, folded or expanded by the person", () => {
  test("every page offers the fold, and the choice is kept in this browser: the next page and a reload open the way it was left", async () => {
    const seen: Record<string, unknown> = {};
    await renderPage("/agents", async (host, app) => {
      await menuDrawn(host);
      // Nothing kept yet: the whole menu, with the fold in its head.
      seen.first = [folded(host), foldButton(host) !== null, dom.localStorage.getItem(KEPT)];
      foldButton(host)!.click();
      await eventually(() => folded(host), 2_000, "folded");
      seen.folded = dom.localStorage.getItem(KEPT);
      // Another page, from the folded menu: folded there too.
      await go(host, app, "/skills");
      seen.next = folded(host);
    });
    // A reload, and a page never opened before.
    seen.reloaded = [await foldedAt("/skills"), await foldedAt("/memories"), await foldedAt("/")];
    await renderPage("/memories", async (host) => {
      await menuDrawn(host);
      expandButton(host)!.click();
      await eventually(() => !folded(host), 2_000, "expanded");
      seen.expanded = dom.localStorage.getItem(KEPT);
    });
    seen.after = [await foldedAt("/agents"), await foldedAt("/")];
    expect(seen.first).toEqual([false, true, null]);
    expect(seen.folded).toBe("true");
    expect(seen.next).toBe(true);
    expect(seen.reloaded).toEqual([true, true, true]);
    expect(seen.expanded).toBe("false");
    expect(seen.after).toEqual([false, false]);
  });

  test("folded, every page of the menu is still a link, named for whoever cannot see its icon", async () => {
    let names: string[] = [];
    await renderPage("/chat", async (host) => {
      await eventually(() => folded(host), 3_000, "the folded menu");
      const nav = expandButton(host)!.closest("div.flex.h-full")?.querySelector('nav[aria-label="Menu"]');
      names = [...(nav?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("aria-label") ?? "");
    });
    expect(names).toEqual(["Home", "Chats", "Work", "Agents", "Skills", "Connectors", "Memory", "System", "Settings"]);
  });
});

describe("the places that fold the menu by themselves", () => {
  test("which they are: Chats, and an automation's own address but not the list of them", () => {
    expect(["/chat", "/chat/ses_1", "/automations/new", "/automations/cron_1", "/automations/new/"].map(foldPlace)).toEqual(["chats", "chats", "automation", "automation", "automation"]);
    expect(["/automations", "/automations/", "/automations/cron_1/runs", "/automation/new", "/work", "/"].map(foldPlace)).toEqual([null, null, null, null, null, null]);
  });

  test("they fold it whatever is kept, and the list of automations keeps the whole menu", async () => {
    expect([await foldedAt("/chat"), await foldedAt("/automations/new"), await foldedAt("/automations/cron_1"), await foldedAt("/automations")]).toEqual([true, true, true, false]);
    dom.localStorage.setItem(KEPT, "false");
    expect([await foldedAt("/chat"), await foldedAt("/automations/new")]).toEqual([true, true]);
  });

  test("an expand on Chats is that visit's: nothing is kept, the page after is as it was kept, and Chats is folded when come back to", async () => {
    const seen: Record<string, unknown> = {};
    await renderPage("/chat", async (host, app) => {
      await eventually(() => folded(host), 3_000, "the folded menu");
      expandButton(host)!.click();
      await eventually(() => !folded(host), 2_000, "expanded");
      seen.kept = dom.localStorage.getItem(KEPT);
      // Expanded, its head offers the fold again, and that too is the visit's.
      foldButton(host)!.click();
      await eventually(() => folded(host), 2_000, "folded again");
      seen.keptFolded = dom.localStorage.getItem(KEPT);
      expandButton(host)!.click();
      await eventually(() => !folded(host), 2_000, "expanded once more");
      // Away to a page that folds nothing: the whole menu, since nothing was kept folded.
      await go(host, app, "/agents");
      seen.agents = folded(host);
      // Back: folded, though it was left expanded.
      await go(host, app, "/chat");
      await eventually(() => folded(host), 2_000, "Chats folded again");
      seen.back = true;
    });
    // A reload of Chats, and the browser's old choices for it and for a canvas, are nothing it reads.
    dom.localStorage.setItem("nouride-chat-menu-open", "true");
    dom.localStorage.setItem("nouride-automation-menu-open", "true");
    seen.reloaded = [await foldedAt("/chat"), await foldedAt("/automations/new")];
    expect(seen.kept).toBeNull();
    expect(seen.keptFolded).toBeNull();
    expect(seen.agents).toBe(false);
    expect(seen.back).toBe(true);
    expect(seen.reloaded).toEqual([true, true]);
  });

  test("with the menu kept folded, an expand on Chats does not unfold the pages after it", async () => {
    dom.localStorage.setItem(KEPT, "true");
    const seen: Record<string, unknown> = {};
    await renderPage("/chat", async (host, app) => {
      await eventually(() => folded(host), 3_000, "the folded menu");
      expandButton(host)!.click();
      await eventually(() => !folded(host), 2_000, "expanded");
      await go(host, app, "/agents");
      await eventually(() => folded(host), 2_000, "Agents folded, as kept");
      seen.agents = true;
      seen.kept = dom.localStorage.getItem(KEPT);
    });
    expect(seen).toEqual({ agents: true, kept: "true" });
  });

  test("an expand beside a canvas is its own visit's too: Chats still folds, and the canvas is folded when opened again", async () => {
    const seen: Record<string, unknown> = {};
    await renderPage("/automations/new", async (host, app) => {
      await eventually(() => folded(host), 3_000, "the folded menu");
      expandButton(host)!.click();
      await eventually(() => !folded(host), 2_000, "expanded");
      seen.kept = dom.localStorage.getItem(KEPT);
      // From the canvas to Chats, both places that fold: expanded in one says nothing of the other.
      await go(host, app, "/chat");
      await eventually(() => folded(host), 2_000, "Chats folded");
      seen.chats = true;
    });
    seen.again = [await foldedAt("/automations/new"), await foldedAt("/automations/cron_1")];
    expect(seen.kept).toBeNull();
    expect(seen.chats).toBe(true);
    expect(seen.again).toEqual([true, true]);
  });
});
