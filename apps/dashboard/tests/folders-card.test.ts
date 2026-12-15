/**
 * The Folders card on an agent's Workspace tab and its add sheet: each folder with its access and its state in the
 * daemon's words, Fix letting the agent in again with the same path and access, Check reading the list again, Remove
 * deleting; an admin adds one from a browser over the host's folders or a pasted path, with Read and write or Read only,
 * and the answer or the refusal is said in the sheet. An account that may not change them sees the list and no controls.
 */

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { eventually } from "./wait.ts";
import { useBorrowedGlobals } from "./borrowed-globals.ts";

const GLOBALS = ["window", "document", "navigator", "localStorage", "HTMLElement", "HTMLDialogElement", "Element", "Node", "Event", "requestAnimationFrame", "cancelAnimationFrame"] as const;
let dom: Window;
let realFetch: typeof fetch;

const borrow = useBorrowedGlobals();

beforeAll(() => {
  dom = new Window({ url: "http://localhost/dashboard/" });
  borrow(dom, GLOBALS);
  realFetch = globalThis.fetch;
});

const mounted: { unmount(): void }[] = [];
const mountRoot = <R extends { unmount(): void }>(root: R): R => (mounted.push(root), root);

afterEach(() => {
  for (const root of mounted.splice(0)) root.unmount();
  globalThis.fetch = realFetch;
  dom.document.body.innerHTML = "";
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const FOLDERS = [
  { path: "/home/peb/projects", access: "write", state: "ready", said: null, fix: null },
  { path: "/srv/data", access: "write", state: "opening", said: "Opens when Nouride restarts.", fix: null },
  { path: "/home/peb/photos", access: "read", state: "closed", said: "Nouva is not let into /home/peb/photos.", fix: "grant" },
  { path: "/Users/p/Desktop", access: "write", state: "privacy", said: "macOS has not let Nouride into the Desktop yet.", fix: "check" },
];

const TREE: Record<string, { parent: string | null; folders: string[]; said?: string }> = {
  "/": { parent: null, folders: ["home", "srv"] },
  "/home": { parent: "/", folders: ["peb"] },
  "/home/peb": { parent: "/home", folders: ["projects", "photos"] },
  "/srv": { parent: "/", folders: [], said: "Nouride cannot look inside /srv." },
};

interface Served {
  kind?: string;
  editable?: boolean;
  folders?: unknown[];
  refuse?: { error: string; plain: string };
  /** A Remove answered 409, moved and not found, until it says where the folder is now or that it is gone. */
  lost?: boolean;
  /** A Remove answered 409: on a drive not connected. */
  offline?: boolean;
}

type Call = { method: string; path: string; body?: unknown };

function serve(options: Served = {}): { calls: Call[]; reads: () => number } {
  const calls: Call[] = [];
  let reads = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    if (url.pathname === "/api/control/folders/browse") {
      const at = url.searchParams.get("path") ?? "/";
      const entry = TREE[at];
      if (!entry) return json({ path: at, parent: null, folders: [], said: "Nouride cannot look there." });
      return json({ path: at, parent: entry.parent, folders: entry.folders.map((name) => ({ name, path: `${at === "/" ? "" : at}/${name}` })), said: entry.said ?? null });
    }
    if (url.pathname !== "/api/control/agents/nova/folders") return json({});
    if (method === "GET") {
      reads += 1;
      return json({ folders: options.folders ?? FOLDERS, kind: options.kind ?? "users", editable: options.editable ?? true });
    }
    calls.push({ method, path: `${url.pathname}${url.search}`, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (method === "POST" && options.refuse) return json(options.refuse, 400);
    if (method === "DELETE" && options.lost && !url.searchParams.has("now-at") && !url.searchParams.has("gone")) {
      return json({ error: "/srv/old, which Nova was let into, was moved and is not found", plain: "/srv/old was moved since Nova was let into it, and is not found. Say where it is now, or that it was deleted." }, 409);
    }
    if (method === "DELETE" && options.offline && !url.searchParams.has("drive-gone")) {
      return json({ error: "/mnt/nas/photos is on a drive that is not connected now", plain: "/mnt/nas/photos is on a drive that is not connected now. Connect it, then press Remove again." }, 409);
    }
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    return json(method === "POST" ? { ok: true, path: body.path, access: body.access, said: `Nova can read and write ${body.path}.`, opens: false, replaced: [] } : { ok: true, path: "/srv/data", access: "write", said: "Nova no longer works in /srv/data.", opens: false, replaced: [] });
  }) as typeof fetch;
  return { calls, reads: () => reads };
}

async function mount(): Promise<HTMLElement> {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { FoldersCard } = await import("@/modules/agents/components/FoldersCard");
  const { ToastProvider } = await import("@/commons/components/ui/toast");
  const host = dom.document.createElement("div") as unknown as HTMLElement;
  dom.document.body.appendChild(host as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mountRoot(createRoot(host)).render(React.createElement(QueryClientProvider, { client }, React.createElement(ToastProvider, null, React.createElement(FoldersCard, { agentId: "nova", name: "Nova" }))));
  await eventually(() => (host.textContent ?? "").includes("Folders Nova works in, beside its own.") && !host.querySelector(".skeleton"), 2_000, "the card");
  return host;
}

function type(input: HTMLInputElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
  setter.call(input, text);
  input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
}

const text = (host: Element) => host.textContent ?? "";
const button = (host: ParentNode, label: string) => [...host.querySelectorAll("button")].find((one) => one.textContent?.trim() === label || one.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
/** The add sheet's dialog, drawn at the body. */
const sheet = () => dom.document.querySelector('[role="dialog"][aria-label="Add a folder"]') as HTMLElement | null;
const rows = (host: HTMLElement) => [...host.querySelectorAll('ul[aria-label="Folders"] > li')].map((row) => row.textContent ?? "");

async function openSheet(host: HTMLElement): Promise<HTMLElement> {
  // The card reads before the button is there: it comes with the folders' answer, which a slow machine has not drawn yet.
  await eventually(() => button(host, "Add a folder") !== undefined, 2_000, "the add button");
  button(host, "Add a folder")!.click();
  await eventually(() => sheet() !== null && (sheet()!.querySelector('ul[aria-label="Folders"] li') !== null), 2_000, "the sheet");
  return sheet()!;
}

describe("an agent's folders", () => {
  test("each row has its path, its access and its state in the daemon's words", async () => {
    serve();
    const host = await mount();
    await eventually(() => rows(host).length === 4, 2_000, "the rows");
    const list = rows(host);
    expect(list[0]).toContain("/home/peb/projects");
    expect(list[0]).toContain("Read and write");
    expect(list[0]).toContain("Ready");
    expect(list[1]).toContain("Opens when Nouride restarts.");
    expect(list[2]).toContain("Read only");
    expect(list[2]).toContain("Nouva is not let into /home/peb/photos.");
    expect(list[3]).toContain("macOS has not let Nouride into the Desktop yet.");
    // A ready folder carries no sentence of the daemon's.
    expect(list[0]).not.toContain("null");
  });

  test("Fix lets the agent in again with the same path and access; Check only reads the list again", async () => {
    const served = serve();
    const host = await mount();
    await eventually(() => rows(host).length === 4, 2_000, "the rows");
    button(host, "Fix /home/peb/photos")!.click();
    await eventually(() => served.calls.length === 1, 2_000, "the fix");
    expect(served.calls).toEqual([{ method: "POST", path: "/api/control/agents/nova/folders", body: { path: "/home/peb/photos", access: "read" } }]);
    const before = served.reads();
    button(host, "Check /Users/p/Desktop")!.click();
    await eventually(() => served.reads() > before, 2_000, "the list read again");
    expect(served.calls).toHaveLength(1);
    // Only a granted-again state has Fix, only a switch in macOS has Check.
    expect(button(host, "Fix /Users/p/Desktop")).toBeUndefined();
    expect(button(host, "Check /home/peb/photos")).toBeUndefined();
  });

  test("Remove deletes the folder", async () => {
    const served = serve();
    const host = await mount();
    await eventually(() => rows(host).length === 4, 2_000, "the rows");
    button(host, "Remove /srv/data")!.click();
    await eventually(() => served.calls.length === 1, 2_000, "the removal");
    expect(served.calls).toEqual([{ method: "DELETE", path: "/api/control/agents/nova/folders?path=%2Fsrv%2Fdata" }]);
  });

  test("a folder moved and not found asks where it is now, or whether it was deleted, and Remove says so", async () => {
    const moved = { path: "/srv/old", access: "write", state: "moved", said: "/srv/old is not where Nova was let into it: moved, renamed or deleted. Remove looks for where it went.", fix: null };
    const served = serve({ folders: [...FOLDERS, moved], lost: true });
    const host = await mount();
    await eventually(() => rows(host).length === 5, 2_000, "the rows");
    expect(rows(host)[4]).toContain("Remove looks for where it went.");
    const asked = () => host.querySelector('form[aria-label="Where /srv/old is now"]') as HTMLFormElement | null;
    expect(asked()).toBeNull();
    button(host, "Remove /srv/old")!.click();
    await eventually(() => asked() !== null, 2_000, "the question");
    expect(text(host)).toContain("Say where it is now, or that it was deleted.");
    const field = asked()!.querySelector('input[aria-label="Where it is now"]') as HTMLInputElement;
    expect(button(asked()!, "Remove from there")!.disabled).toBe(true);
    type(field, " /srv/old-2026 ");
    await eventually(() => button(asked()!, "Remove from there")!.disabled === false, 2_000, "the button");
    button(asked()!, "Remove from there")!.click();
    await eventually(() => served.calls.length === 2, 2_000, "the second removal");
    expect(served.calls[1]).toEqual({ method: "DELETE", path: "/api/control/agents/nova/folders?path=%2Fsrv%2Fold&now-at=%2Fsrv%2Fold-2026" });
    await eventually(() => asked() === null, 2_000, "the question gone");
    button(host, "Remove /srv/old")!.click();
    await eventually(() => asked() !== null, 2_000, "asked again");
    button(asked()!, "It was deleted")!.click();
    await eventually(() => served.calls.length === 4, 2_000, "the removal said gone");
    expect(served.calls[3]!.path).toBe("/api/control/agents/nova/folders?path=%2Fsrv%2Fold&gone=1");
  });

  test("a folder on a drive not connected says so, and Remove asks nothing of where it is: it says to connect the drive", async () => {
    const offline = { path: "/mnt/nas/photos", access: "write", state: "offline", said: "/mnt/nas/photos is on a drive that is not connected now, so what Nova was let into there cannot be taken back yet: connect it, then press Remove again.", fix: null };
    serve({ folders: [...FOLDERS, offline], offline: true });
    const host = await mount();
    await eventually(() => rows(host).length === 5, 2_000, "the rows");
    expect(rows(host)[4]).toContain("is on a drive that is not connected now");
    button(host, "Remove /mnt/nas/photos")!.click();
    await eventually(() => text(host).includes("Connect it, then press Remove again."), 2_000, "the refusal");
    expect(host.querySelector('form[aria-label="Where /mnt/nas/photos is now"]')).toBeNull();
    expect(text(host)).not.toContain("It was deleted");
  });

  test("a drive not connected may be said to be gone for good, and only then is its folder let go", async () => {
    const offline = { path: "/mnt/nas/photos", access: "write", state: "offline", said: "/mnt/nas/photos is on a drive that is not connected now.", fix: null };
    const served = serve({ folders: [...FOLDERS, offline], offline: true });
    const host = await mount();
    await eventually(() => rows(host).length === 5, 2_000, "the rows");
    expect(text(host)).not.toContain("The drive is gone for good");
    button(host, "Remove /mnt/nas/photos")!.click();
    const asked = () => host.querySelector<HTMLElement>('[aria-label="Whether the drive of /mnt/nas/photos is gone for good"]');
    await eventually(() => asked() !== null, 2_000, "the question");
    expect(asked()!.textContent).toContain("Only if it died or was wiped");
    button(asked()!, "The drive is gone for good")!.click();
    await eventually(() => served.calls.some((call) => call.path.endsWith("&drive-gone=1")), 2_000, "the removal said the drive is gone");
    expect(served.calls.map((call) => call.path).filter((path) => path.startsWith("/api/control/agents/nova/folders?"))).toEqual(["/api/control/agents/nova/folders?path=%2Fmnt%2Fnas%2Fphotos", "/api/control/agents/nova/folders?path=%2Fmnt%2Fnas%2Fphotos&drive-gone=1"]);
  });

  test("with no folders it says the agent works in its own alone", async () => {
    serve({ folders: [] });
    const host = await mount();
    await eventually(() => text(host).includes("Nova works in its own folder alone."), 2_000, "the empty line");
    expect(button(host, "Add a folder")).toBeDefined();
  });

  test("an account that may not change them sees the list and neither Add, Fix nor Remove", async () => {
    serve({ editable: false });
    const host = await mount();
    await eventually(() => rows(host).length === 4, 2_000, "the rows");
    expect(button(host, "Add a folder")).toBeUndefined();
    expect(button(host, "Remove /srv/data")).toBeUndefined();
    expect(button(host, "Fix /home/peb/photos")).toBeUndefined();
  });

  test("a shared user and a container each have their line, and a plain install has none", async () => {
    serve({ kind: "shared" });
    let host = await mount();
    await eventually(() => text(host).includes("Every agent here runs as Nouride's own user: a folder is ready when that user can open it."), 2_000, "the shared line");
    expect(text(host)).not.toContain("Nouride runs in a container here");
    for (const root of mounted.splice(0)) root.unmount();
    dom.document.body.innerHTML = "";
    serve({ kind: "container" });
    host = await mount();
    await eventually(() => text(host).includes("Nouride runs in a container here: a folder of this machine is added once it is mounted."), 2_000, "the container line");
    expect(text(host)).not.toContain("Every agent here runs as");
    for (const root of mounted.splice(0)) root.unmount();
    dom.document.body.innerHTML = "";
    serve({ kind: "users" });
    host = await mount();
    await eventually(() => rows(host).length === 4, 2_000, "the rows");
    expect(text(host)).not.toContain("Every agent here runs as");
    expect(text(host)).not.toContain("Nouride runs in a container here");
  });
});

/** A window of that many pixels across for the test that calls it: a `(min-width: …)` a page asks for matches where it has it. */
function atWidth(px: number): void {
  const view = dom.window as unknown as { matchMedia: (query: string) => unknown };
  const was = view.matchMedia;
  view.matchMedia = (query: string) => {
    const asked = /\(min-width: (\d+)px\)/.exec(query);
    return { matches: asked ? px >= Number(asked[1]) : false, media: query, addEventListener: () => {}, removeEventListener: () => {} };
  };
  restore.push(() => (view.matchMedia = was));
}
const restore: (() => void)[] = [];
afterEach(() => {
  for (const undo of restore.splice(0)) undo();
});

describe("where the add panel opens", () => {
  test("from a tablet's width up it is a centred dialog at the body, held to the window, with its list scrolling in itself", async () => {
    for (const px of [768, 1280]) {
      atWidth(px);
      serve();
      const host = await mount();
      const box = await openSheet(host);
      expect(box.classList.contains("modal-open")).toBe(true);
      expect(box.closest("[data-sheet]")).toBeNull();
      expect(box.querySelector(".modal-box")!.className).toContain("max-h-[90dvh]");
      expect(box.querySelector('ul[aria-label="Folders"]')!.className).toContain("overflow-y-auto");
      // The folder list, the path field, Access and Add are all inside the one box.
      for (const part of ['ul[aria-label="Folders"]', 'input[aria-label="Or paste a path"]', '[role="radiogroup"]']) expect(box.querySelector(part)).not.toBeNull();
      expect(button(box, "Add")).toBeDefined();
      expect(host.contains(box)).toBe(false);
      for (const root of mounted.splice(0)) root.unmount();
      dom.document.body.innerHTML = "";
    }
  });

  test("the dialog closes by its close button, by a press outside it and by Escape", async () => {
    atWidth(1280);
    serve();
    const host = await mount();
    for (const close of [(box: HTMLElement) => button(box, "Close Add a folder")!.click(), (box: HTMLElement) => button(box, "Close")!.click(), () => dom.document.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))]) {
      const box = await openSheet(host);
      close(box);
      await eventually(() => sheet() === null, 2_000, "the dialog gone");
    }
  });

  test("on a phone it is the bottom sheet, with its own head and no dialog box", async () => {
    atWidth(390);
    serve();
    const host = await mount();
    const box = await openSheet(host);
    expect(box.hasAttribute("data-sheet")).toBe(true);
    expect(box.hasAttribute("data-open")).toBe(true);
    expect(box.querySelector("h2")?.textContent).toBe("Add a folder");
    expect(dom.document.querySelector(".modal")).toBeNull();
    expect(button(box, "Close Add a folder")).toBeDefined();
  });
});

describe("the add sheet", () => {
  test("lists the folders from the root, goes into one and up again, and says why nothing is listed", async () => {
    serve();
    const host = await mount();
    const box = await openSheet(host);
    const names = () => [...box.querySelectorAll('ul[aria-label="Folders"] li')].map((row) => row.textContent?.trim() ?? "");
    expect(names()).toEqual(["home", "srv"]);
    button(box, "Open home")!.click();
    await eventually(() => names().includes("peb"), 2_000, "home");
    expect(names()[0]).toContain("Up one folder");
    button(box, "Open peb")!.click();
    await eventually(() => names().includes("projects"), 2_000, "peb");
    expect(box.querySelector("nav")?.textContent).toContain("home");
    expect(box.querySelector("nav")?.textContent).toContain("peb");
    button(box, "Up one folder")!.click();
    await eventually(() => names().includes("peb") && !names().includes("projects"), 2_000, "back in home");
    button(box, "/")!.click();
    await eventually(() => names().includes("srv"), 2_000, "the root");
    button(box, "Open srv")!.click();
    await eventually(() => text(box).includes("Nouride cannot look inside /srv."), 2_000, "the said line");
  });

  test("picking a folder fills the path; Add posts the path with the access chosen, and the answer is said", async () => {
    const served = serve();
    const host = await mount();
    const box = await openSheet(host);
    button(box, "Open home")!.click();
    await eventually(() => button(box, "Open peb") !== undefined, 2_000, "home");
    button(box, "Open peb")!.click();
    await eventually(() => button(box, "projects") !== undefined, 2_000, "peb");
    button(box, "projects")!.click();
    const field = () => box.querySelector('input[aria-label="Or paste a path"]') as HTMLInputElement;
    await eventually(() => field().value === "/home/peb/projects", 2_000, "the path filled");
    expect(field().className).toContain("font-mono");
    // Read and write is the default; Read only is the other.
    expect(box.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe("Read and write");
    button(box, "Read only")!.click();
    await eventually(() => box.querySelector('[role="radio"][aria-checked="true"]')?.textContent === "Read only", 2_000, "Read only chosen");
    const before = served.reads();
    button(box, "Add")!.click();
    await eventually(() => served.calls.length === 1, 2_000, "the add");
    expect(served.calls).toEqual([{ method: "POST", path: "/api/control/agents/nova/folders", body: { path: "/home/peb/projects", access: "read" } }]);
    await eventually(() => text(box).includes("Nova can read and write /home/peb/projects."), 2_000, "the answer");
    await eventually(() => served.reads() > before, 2_000, "the list read again");
  });

  test("a pasted path is sent with Read and write by default, and says Letting Nova in while it works", async () => {
    const served = serve();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") await held;
      return inner(input, init);
    }) as typeof fetch;
    const host = await mount();
    const box = await openSheet(host);
    expect(button(box, "Add")!.disabled).toBe(true);
    type(box.querySelector('input[aria-label="Or paste a path"]') as HTMLInputElement, " /srv/data ");
    await eventually(() => button(box, "Add")!.disabled === false, 2_000, "Add");
    button(box, "Add")!.click();
    await eventually(() => text(box).includes("Letting Nova in…"), 2_000, "the working line");
    expect(button(box, "Add")!.disabled).toBe(true);
    release();
    await eventually(() => served.calls.length === 1, 2_000, "the add");
    expect(served.calls[0]!.body).toEqual({ path: "/srv/data", access: "write" });
    await eventually(() => !text(box).includes("Letting Nova in…"), 2_000, "the working line gone");
  });

  test("a refusal says the daemon's plain sentence and keeps the form", async () => {
    serve({ refuse: { error: "No such folder: /nope", plain: "There is no folder at /nope on this machine." } });
    const host = await mount();
    const box = await openSheet(host);
    type(box.querySelector('input[aria-label="Or paste a path"]') as HTMLInputElement, "/nope");
    await eventually(() => button(box, "Add")!.disabled === false, 2_000, "Add");
    button(box, "Add")!.click();
    await eventually(() => (box.querySelector('[role="alert"]')?.textContent ?? "").includes("There is no folder at /nope on this machine."), 2_000, "the refusal");
    expect(button(box, "Add")).toBeDefined();
  });
});
