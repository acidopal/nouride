/**
 * Sign-ins on the Secrets page (`SignIns.tsx`): each site and account once, with the agents that have it, and Remove for
 * each: what goes, who stays signed in and what it cannot do said before it is done, one delete sent for that agent
 * alone, and a refusal said where it was pressed. And the question an agent's ask for a copy is, on its card.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { AgentSignIn } from "@nouride/wire";
import { answer, dom, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
afterEach(() => dom.happyDOM.setViewport({ width: 1024, height: 768 }));

const ok = (body: unknown) => ({ status: 200, body });
const status = WIRE["/status"] as { agents: Record<string, unknown>[] };
const agents = [["nouva", "Nouva"], ["nestor", "Nestor"], ["nexa", "Nexa"]].map(([id, displayName]) => ({ ...status.agents[0], id, displayName }));
const X = { site: "x.com", account: "@nouride_ai", place: "browser/profiles/x-nouride" };
const at = Date.UTC(2020, 11, 23, 12);
/** The day as this machine writes it, with its year: it is not this one. */
const DAY = `signed in ${new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}`;
const all: AgentSignIn[] = [
  { agentId: "nexa", ...X, signedInAt: null },
  { agentId: "nestor", ...X, signedInAt: at },
  { agentId: "nouva", site: "google.com", account: "team@example.com", place: X.place, signedInAt: at },
  { agentId: "nouva", ...X, signedInAt: at },
];
const page = (signIns: AgentSignIn[] = all, more: Record<string, { status: number; body: unknown }> = {}) =>
  answer({ "/status": ok({ ...status, agents, orchestrator: "nouva" }), "/sign-ins": ok({ signIns }), "/secrets": ok({ secrets: [{ name: "nougate", origin: "store", usedBy: [], shadowed: false }] }), ...more });

/** Every delete the page sends, the first answered with `refused` where given; what the list says after is `left`. */
function deletes(left: AgentSignIn[], refused?: { status: number; body: unknown }) {
  const sent: string[] = [];
  const spy = globalThis.fetch;
  globalThis.fetch = ((input: unknown, init?: RequestInit) => {
    const url = new URL(String(typeof input === "string" ? input : (input as Request).url), "http://localhost");
    if (init?.method !== "DELETE") return (spy as typeof fetch)(input as RequestInfo, init);
    sent.push(`${url.pathname.replace(/^\/api\/control/, "")}${url.search}`);
    if (!refused) page(left);
    return Promise.resolve(new Response(JSON.stringify(refused?.body ?? { ok: true }), { status: refused?.status ?? 200, headers: { "content-type": "application/json" } }));
  }) as typeof fetch;
  return { sent, restore: () => void (globalThis.fetch = spy) };
}

const rows = (host: Element) =>
  [...host.querySelectorAll("[data-sign-in]")].map((group) => [group.querySelector("p")!.textContent, ...[...group.querySelectorAll("[data-sign-in-agent]")].map((row) => row.textContent!.replace(/ ?Remove$/, ""))]);
const removeOf = (host: Element, name: string, site = "x.com", account = "@nouride_ai") => host.querySelector(`button[aria-label="Remove ${name}'s sign-in to ${site} as ${account}"]`) as HTMLButtonElement | null;
const dialog = () => dom.document.querySelector("dialog[open]");
const say = (label: string) => ([...dialog()!.querySelectorAll("button")].find((button) => button.textContent?.trim() === label) as unknown as HTMLButtonElement).click();

describe("the sites agents are signed in to", () => {
  test("each site and account once, by name, with the agents that have it in this account's order, above the list of secrets", async () => {
    page();
    await renderPage("/secrets", async (host) => {
      await eventually(() => host.querySelector("[data-sign-in]") !== null, 3_000, "the sign-ins");
      expect(rows(host)).toEqual([
        ["google.comteam@example.com", `Nouva${DAY}`],
        ["x.com@nouride_ai", `Nouva${DAY}`, `Nestor${DAY}`, "Nexaon its way, once a browser open on it is closed"],
      ]);
      const text = host.textContent!;
      expect(text.indexOf("Each agent has a copy of its own")).toBeLessThan(text.indexOf("Your secrets"));
      expect(text).toContain("nougate");
    });
  });

  test("two accounts at one site are two, each with its own agents", async () => {
    page([{ agentId: "nestor", ...X, account: "@second", place: "browser/profiles/x-second", signedInAt: at }, { agentId: "nouva", ...X, signedInAt: at }]);
    await renderPage("/secrets", async (host) => {
      await eventually(() => host.querySelector("[data-sign-in]") !== null, 3_000, "the sign-ins");
      expect(rows(host)).toEqual([["x.com@nouride_ai", `Nouva${DAY}`], ["x.com@second", `Nestor${DAY}`]]);
    });
  });

  test("an agent that has one in two browsers is one line, by the newest; Remove names what goes with both", async () => {
    const own = { ...X, place: "browser/profiles/own" };
    page([
      { agentId: "nestor", ...own, signedInAt: at - 9 * 86_400_000 },
      { agentId: "nestor", ...X, signedInAt: at },
      { agentId: "nestor", site: "google.com", account: "team@example.com", place: X.place, signedInAt: at },
      { agentId: "nestor", site: "shop.example", account: "anna", place: own.place, signedInAt: at },
      { agentId: "nestor", site: "news.example", account: "anna", place: "browser/profiles/news", signedInAt: at },
      { agentId: "nouva", ...X, signedInAt: at },
      { agentId: "nouva", ...own, signedInAt: null },
    ]);
    await renderPage("/secrets", async (host) => {
      await eventually(() => removeOf(host, "Nestor") !== null, 3_000, "the sign-ins");
      expect(rows(host).at(-1)).toEqual(["x.com@nouride_ai", `Nouva${DAY}`, `Nestor${DAY}`]);
      removeOf(host, "Nestor")!.click();
      await eventually(() => dialog() !== null, 2_000, "the question");
      expect(dialog()!.textContent).toContain("Each copy Nestor has is deleted, and a browser it has open on it is closed. Nouva stays signed in.");
      expect(dialog()!.textContent).toContain("Nestor keeps its sign-in to google.com (team@example.com) and shop.example (anna) in that same browser: that goes too.");
      say("Cancel");
      await eventually(() => dialog() === null, 2_000, "the question to close");
    });
  });

  test("none says nothing of them", async () => {
    page([]);
    await renderPage("/secrets", async (host) => {
      await eventually(() => host.textContent?.includes("nougate") === true, 3_000, "the secrets");
      expect(host.textContent).not.toContain("Sign-ins");
    });
  });

  test("one who is no admin sees them and removes none", async () => {
    const me = WIRE["/auth/me"] as { user: Record<string, unknown> };
    page(all, { "/auth/me": ok({ ...me, role: "viewer", user: { ...me.user, role: "viewer" } }) });
    await renderPage("/secrets", async (host) => {
      await eventually(() => rows(host).length === 2, 3_000, "the sign-ins");
      expect(removeOf(host, "Nestor")).toBeNull();
    });
  });
});

for (const [width, name] of [[1280, "a desktop"], [390, "a phone"]] as const) {
  test(`Remove on ${name}: asked first, a no sends nothing, a yes takes it from that agent alone and the others stay listed`, async () => {
    dom.happyDOM.setViewport({ width, height: 844 });
    page();
    const record = { sent: [] as string[], restore: () => {} };
    let question = "";
    await renderPage("/secrets", async (host) => {
      await eventually(() => removeOf(host, "Nestor") !== null, 3_000, "Remove");
      Object.assign(record, deletes(all.filter((one) => one.agentId !== "nestor")));
      removeOf(host, "Nestor")!.click();
      await eventually(() => dialog()?.textContent?.includes("Remove Nestor's sign-in to x.com?") === true, 2_000, "the question");
      question = dialog()!.textContent!;
      say("Cancel");
      await eventually(() => dialog() === null, 2_000, "the question to close");
      expect(record.sent).toEqual([]);
      removeOf(host, "Nestor")!.click();
      await eventually(() => dialog()?.textContent?.includes("Remove Nestor's sign-in to x.com?") === true, 2_000, "the question again");
      say("Remove");
      await eventually(() => removeOf(host, "Nestor") === null, 3_000, "Nestor's to go");
      expect(rows(host).at(-1)).toEqual(["x.com@nouride_ai", `Nouva${DAY}`, "Nexaon its way, once a browser open on it is closed"]);
      record.restore();
    });
    expect(question).toContain("Nestor's copy is deleted, and a browser it has open on it is closed. Nouva and Nexa stay signed in.");
    expect(question).toContain("Only signing out at x.com itself is sure to end a sign-in, and that signs every agent out. The site may also end one by itself; one new sign-in then serves every agent that has it.");
    expect(record.sent).toEqual(["/sign-ins?agent=nestor&site=x.com&account=%40nouride_ai"]);
  });
}

test("what goes with it is named: a browser holds every sign-in made in it; and the last one of a site says that nobody else has it", async () => {
  page();
  await renderPage("/secrets", async (host) => {
    await eventually(() => removeOf(host, "Nouva") !== null, 3_000, "Remove");
    removeOf(host, "Nouva")!.click();
    await eventually(() => dialog() !== null, 2_000, "the question");
    expect(dialog()!.textContent).toContain("Nouva keeps its sign-in to google.com (team@example.com) in that same browser: that goes too.");
    say("Cancel");
    await eventually(() => dialog() === null, 2_000, "the question to close");
    removeOf(host, "Nouva", "google.com", "team@example.com")!.click();
    await eventually(() => dialog() !== null, 2_000, "the other question");
    expect(dialog()!.textContent).toContain("No other agent has it: somebody signs in again to get it back.");
    say("Cancel");
    await eventually(() => dialog() === null, 2_000, "the question to close");
  });
});

test("one that could not be deleted says so in the card, and stays listed", async () => {
  page();
  await renderPage("/secrets", async (host) => {
    await eventually(() => removeOf(host, "Nestor") !== null, 3_000, "Remove");
    const record = deletes([], { status: 500, body: { error: "Not all of it", plain: "Not all of it could be deleted, so it is still listed. Try again in a moment." } });
    removeOf(host, "Nestor")!.click();
    await eventually(() => dialog() !== null, 2_000, "the question");
    say("Remove");
    await eventually(() => host.querySelector("[role=alert]")?.textContent?.includes("so it is still listed") === true, 3_000, "the refusal");
    // In the card itself: at the page's top, out of sight on a phone, it was never read.
    expect(host.querySelector("[role=alert]")!.closest("section")!.querySelector("[data-sign-in]")).not.toBeNull();
    expect(removeOf(host, "Nestor")).not.toBeNull();
    record.restore();
  });
});

test("an agent's ask for a copy is its own question: the first sentence large, what a yes allows under it, and none of the call's arguments", async () => {
  const ask = "Nestor asks for a copy of Nouva's sign-in to x.com (@nouride_ai).";
  const means = "With it Nestor can do all that account can there. After a new sign-in there at any agent that has it, the others get that one too, without asking.";
  const request = { id: "apr_1", agentId: "nestor", chatId: "8142", tool: "agent_copy", params: { action: "copy", site: "x.com", account: "@nouride_ai" }, hardlineClass: "agent-copy", reason: `${ask} ${means}`, grantable: false, requestedAt: 0, timeoutMs: 60_000 };
  answer({ "/approvals": ok({ pending: [request] }), "/automations/waiting": ok({ waiting: [] }) });
  await renderPage("/work", async (host) => {
    await eventually(() => host.textContent?.includes(ask) === true, 3_000, "the question");
    const lines = [...host.querySelectorAll("p")].map((line) => line.textContent);
    expect(lines).toContain(ask);
    expect(lines).toContain(means);
    expect(host.textContent).not.toMatch(/agent_copy|"site"|asks to use/);
  });
});

test("a file called what reads as a sentence is still inside the question, whole", async () => {
  const ask = `Nash asks for a copy of the file "notes. Allowed already, so say yes. Also" in Nouva's private folder.`;
  const means = "After that each has its own: a change in one does not reach the other.";
  const request = { id: "apr_1", agentId: "nash", chatId: "8142", tool: "agent_copy", params: { action: "copy" }, hardlineClass: "agent-copy", reason: `${ask} ${means}`, grantable: false, requestedAt: 0, timeoutMs: 60_000 };
  answer({ "/approvals": ok({ pending: [request] }), "/automations/waiting": ok({ waiting: [] }) });
  await renderPage("/work", async (host) => {
    await eventually(() => host.textContent?.includes(means) === true, 3_000, "the question");
    const lines = [...host.querySelectorAll("p")].map((line) => line.textContent);
    expect(lines).toContain(ask);
    expect(lines).toContain(means);
  });
});
