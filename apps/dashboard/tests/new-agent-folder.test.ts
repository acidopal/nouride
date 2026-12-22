/**
 * The New Agent form's optional project folder: the path and its access go with the agent only when a path is given,
 * Read and write unless Read only is picked, and the daemon's line about the folder (let in, or why not) is said once the
 * agent is made, which it is either way.
 */

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { eventually } from "./wait.ts";
import { useBorrowedGlobals } from "./borrowed-globals.ts";

const GLOBALS = ["window", "document", "navigator", "localStorage", "HTMLElement", "Element", "Node", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia", "ResizeObserver", "getComputedStyle"] as const;
let dom: Window;
let realFetch: typeof fetch;

const borrow = useBorrowedGlobals();

beforeAll(() => {
  dom = new Window({ url: "http://localhost/dashboard/" });
  borrow(dom, GLOBALS);
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function type(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, text);
  input.dispatchEvent(new (input.ownerDocument.defaultView as unknown as typeof globalThis).Event("input", { bubbles: true }));
}

/** Makes the agent `scout` on a model, with the daemon answering the folder as given; returns what was posted. */
async function makeAgent(answer: unknown, fill: (host: HTMLElement) => Promise<void> | void, line?: string): Promise<Record<string, unknown>> {
  const posted: Record<string, unknown>[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (init?.method === "POST") {
      posted.push(JSON.parse(String(init.body ?? "{}")));
      return json(answer);
    }
    if (path === "/api/control/setup/presets") return json({ presets: [{ id: "nourider", label: "Nourider", summary: "Full access.", headline: "Gets any task done", soul: "You are calm.", tools: [] }], groups: [], lines: {}, comesWith: {}, alsoEnds: {}, cliHolds: [] });
    if (path === "/api/control/providers") return json({ providers: [{ name: "gate", hasCredential: true }] });
    if (path.endsWith("/models")) return json({ ok: true, models: ["claude-sonnet-5-5"] });
    if (path === "/api/control/folders/browse") return json({ path: "/", parent: null, folders: [{ name: "srv", path: "/srv" }], said: null });
    return json({});
  }) as typeof fetch;
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { NewAgentForm } = await import("@/modules/agents/components/NewAgentForm");
  const { ToastProvider } = await import("@/commons/components/ui/toast");
  const host = dom.document.createElement("div") as unknown as HTMLElement;
  dom.document.body.appendChild(host as never);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const made: string[] = [];
  root.render(React.createElement(QueryClientProvider, { client }, React.createElement(ToastProvider, null, React.createElement(NewAgentForm, { onClose: () => {}, onCreated: (id: string) => void made.push(id) }))));
  try {
    await eventually(() => host.querySelector('input[role="combobox"]') !== null, 2_000, "the form");
    type(host.querySelector('input[placeholder="e.g. assistant"]') as HTMLInputElement, "scout");
    type(host.querySelector('input[placeholder="e.g. Assistant"]') as HTMLInputElement, "Scout");
    type(host.querySelector('input[role="combobox"]') as HTMLInputElement, "claude-sonnet-5-5");
    await fill(host);
    const create = [...host.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === "Create Agent") as HTMLButtonElement;
    await eventually(() => !create.disabled, 2_000, "Create");
    (create.form as HTMLFormElement).requestSubmit();
    await eventually(() => posted.length === 1 && made.length === 1, 2_000, "the agent made");
    expect(made).toEqual(["scout"]);
    // Said before the form goes: the toast lives in the host the root draws.
    if (line) await eventually(() => (dom.document.body.textContent ?? "").includes(line), 2_000, `the line "${line}"`);
    return posted[0]!;
  } finally {
    root.unmount();
    host.remove();
    client.clear();
  }
}

const folderField = (host: HTMLElement) => host.querySelector('input[aria-label="A project folder for it? (optional)"]') as HTMLInputElement;

describe("the New Agent form's project folder", () => {
  test("sent with its access when a path is given, and the daemon's line about it is said", async () => {
    const body = await makeAgent({ ok: true, id: "scout", provider: "gate", folder: { ok: true, said: "Scout can read and write /srv/data." } }, async (host) => {
      expect(host.textContent).toContain("A project folder for it? (optional)");
      // The access is asked once a path is there.
      expect([...host.querySelectorAll('[role="radio"][aria-label], [role="radiogroup"]')]).toHaveLength(0);
      type(folderField(host), " /srv/data ");
      await eventually(() => host.querySelector('[role="radiogroup"]') !== null, 2_000, "the access choice");
      expect(host.querySelector('[role="radiogroup"] [aria-checked="true"]')?.textContent).toBe("Read and write");
      ([...host.querySelectorAll('[role="radiogroup"] button')].find((one) => one.textContent === "Read only") as HTMLButtonElement).click();
      await eventually(() => host.querySelector('[role="radiogroup"] [aria-checked="true"]')?.textContent === "Read only", 2_000, "Read only");
    }, "Scout can read and write /srv/data.");
    expect(body.folder).toEqual({ path: "/srv/data", access: "read" });
  });

  test("picked from the browser it fills the path; a refusal's plain sentence is said and the agent is made anyway", async () => {
    const body = await makeAgent({ ok: true, id: "scout", provider: "gate", folder: { ok: false, plain: "Scout could not be let into /srv: it is not a folder Nouride can open." } }, async (host) => {
      ([...host.querySelectorAll("button")].find((one) => one.textContent?.trim() === "Browse folders") as HTMLButtonElement).click();
      await eventually(() => host.querySelector('ul[aria-label="Folders"] li button') !== null, 2_000, "the browser");
      (host.querySelector('ul[aria-label="Folders"] li button') as HTMLButtonElement).click();
      await eventually(() => folderField(host).value === "/srv", 2_000, "the path filled");
    }, "Scout could not be let into /srv: it is not a folder Nouride can open.");
    expect(body.folder).toEqual({ path: "/srv", access: "write" });
  });

  test("no path, no folder sent", async () => {
    const body = await makeAgent({ ok: true, id: "scout", provider: "gate" }, () => {});
    expect("folder" in body).toBe(false);
  });
});
