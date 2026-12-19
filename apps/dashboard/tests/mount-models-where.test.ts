/**
 * Where a person is on the Models page is in its address: the Coding CLIs tab, and the CLI whose row is open. A link
 * names both (an agent's Brain tab, Home's update badge), and a reload, which the menu now offers, comes back to the same
 * tab and the same CLI where it went back to Model providers with every row closed. And the page's two asks: the
 * header's "to add a model" on Model providers, "about coding CLIs" in the Coding CLIs' own explanation, never both.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { CODING_CLIS_ASK } from "@/commons/components/agents/page-asks";
import { answer, dom, recordPosts, renderPage, useMountHarness } from "./mount-harness.ts";
import { AT_REST, boxIn, card, LAST_AGENT_KEY } from "./floating-chat-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

afterEach(() => dom.localStorage.removeItem(LAST_AGENT_KEY));

const ok = (body: unknown) => ({ status: 200, body });
const cli = (id: string, name: string) => ({ id, name, installed: true, version: "1.0.0", install: "npm i -g", shared: false, canLogin: true, accounts: [] });
const CLIS = { ...AT_REST, "/cli-accounts": ok({ clis: [cli("claude-code", "Claude Code"), cli("codex", "Codex")] }), "/external-clis/claude-code/job": ok({ job: null }), "/external-clis/codex/job": ok({ job: null }) };

const openRows = (host: HTMLElement) => [...host.querySelectorAll("[data-cli-row]")].filter((row) => row.getAttribute("data-open") === "yes").map((row) => row.getAttribute("data-cli-row"));
const head = (host: HTMLElement, id: string) => host.querySelector(`[data-cli-row="${id}"] > button`) as HTMLButtonElement;
const tab = (host: HTMLElement, words: string) => [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === words) as HTMLButtonElement;
const asks = (host: HTMLElement) => [...host.querySelectorAll("button")].map((button) => button.getAttribute("title") ?? "").filter((title) => title.startsWith("Ask Nouva"));

describe("the Models page's address", () => {
  test("a link to one CLI opens the Coding CLIs on that CLI's row", async () => {
    answer(CLIS);
    await renderPage("/models?tab=clis&cli=codex", async (host, app) => {
      await eventually(() => host.querySelectorAll("[data-cli-row]").length === 2, 3_000, "the rows");
      expect(openRows(host)).toEqual(["codex"]);
      expect(app.search()).toEqual({ tab: "clis", cli: "codex" });
    });
  });

  test("it follows the person: the tab, the row opened, the row closed, and back to Model providers", async () => {
    answer(CLIS);
    await renderPage("/models", async (host, app) => {
      await eventually(() => tab(host, "Coding CLIs") !== undefined, 3_000, "the tabs");
      expect(app.search()).toEqual({});
      tab(host, "Coding CLIs").click();
      await eventually(() => host.querySelectorAll("[data-cli-row]").length === 2, 3_000, "the rows");
      expect(app.search()).toEqual({ tab: "clis" });
      expect(openRows(host)).toEqual([]);
      head(host, "claude-code").click();
      await eventually(() => app.search().cli === "claude-code", 2_000, "the row in the address");
      expect(app.search()).toEqual({ tab: "clis", cli: "claude-code" });
      head(host, "codex").click();
      await eventually(() => app.search().cli === "codex", 2_000, "the other row in the address");
      head(host, "codex").click();
      await eventually(() => app.search().cli === undefined, 2_000, "no row in the address");
      expect(app.search()).toEqual({ tab: "clis" });
      tab(host, "Model providers").click();
      await eventually(() => app.search().tab === undefined, 2_000, "the address back to the page's own");
      expect(app.search()).toEqual({});
      expect(app.location()).toBe("/models");
    });
  });

  test("a CLI named alone means its tab; what is not a CLI's id is not read at all", async () => {
    answer(CLIS);
    await renderPage("/models?cli=codex", async (host, app) => {
      await eventually(() => host.querySelectorAll("[data-cli-row]").length === 2, 3_000, "the rows");
      expect(app.search()).toEqual({ tab: "clis", cli: "codex" });
      expect(openRows(host)).toEqual(["codex"]);
    });
    // The page is handed nothing of it: no tab taken from it, no row looked for by it. With the tab named, no row opens.
    for (const bad of ["..%2Fsecrets", "Codex", "a%20b", "-x"]) {
      await renderPage(`/models?cli=${bad}`, async (host) => {
        await eventually(() => tab(host, "Coding CLIs") !== undefined, 3_000, "the page");
        expect({ bad, rows: host.querySelectorAll("[data-cli-row]").length }).toEqual({ bad, rows: 0 });
      });
      await renderPage(`/models?tab=clis&cli=${bad}`, async (host) => {
        await eventually(() => host.querySelectorAll("[data-cli-row]").length === 2, 3_000, "the rows");
        expect({ bad, open: openRows(host) }).toEqual({ bad, open: [] });
      });
    }
  });
});

describe("the Models page's asks", () => {
  test("one on a screen: to add a model on Model providers, about coding CLIs on the Coding CLIs", async () => {
    answer(CLIS);
    await renderPage("/models", async (host) => {
      await eventually(() => asks(host).length > 0, 3_000, "the header's ask");
      expect(asks(host)).toEqual(["Ask Nouva to add a model"]);
      tab(host, "Coding CLIs").click();
      await eventually(() => asks(host).join() === "Ask Nouva about coding CLIs", 3_000, "the Coding CLIs' own ask, alone");
    });
  });

  test("about coding CLIs writes a general question in the chat over the page, for the person to send: nothing is sent", async () => {
    // Its conversation still on its way: the chat over the page knows whose it opened, and its box says so meanwhile.
    answer({ ...CLIS, "/sessions/ses_1/turns": { status: 200, body: null, hold: true } });
    const posted = recordPosts();
    try {
      await renderPage("/models?tab=clis", async (host, app) => {
        await eventually(() => asks(host).length === 1, 3_000, "the ask");
        (host.querySelector('button[title="Ask Nouva about coding CLIs"]') as HTMLButtonElement).click();
        await eventually(() => boxIn(card())?.value === CODING_CLIS_ASK.message, 3_000, "the question in the box");
        expect(boxIn(card())!.getAttribute("placeholder")).toBe("Message Nouva…");
        // What it asks: what one is, what it is for, what it takes to start. Nothing of this server's is written into it.
        expect(CODING_CLIS_ASK.message).toBe("Tell me about coding CLIs here: what one is, what an agent that works inside one is good for, and what I would need to start using one on this server.");
        expect(app.search()).toEqual({ tab: "clis" });
      });
      expect(posted.posts.filter((post) => post.path === "/chat/send")).toEqual([]);
    } finally {
      posted.restore();
    }
  });
});
