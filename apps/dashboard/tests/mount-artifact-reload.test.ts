/**
 * The bar's Reload (`ArtifactBar.tsx`, `ArtifactView.tsx`). In Preview the page is loaded again from a new address, so
 * its scripts run again from the start; in Edit it is opened again through Preview, as after the agent's change; with
 * words not saved it waits, saying why, since a load would drop them. Beside it, its folder, for an admin.
 */

import { beforeEach, expect, test } from "bun:test";
import { answer, dom, recordPosts, renderPage, useMountHarness, viewsAsked, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
beforeEach(() => dom.localStorage.clear());

const ok = (body: unknown) => ({ status: 200, body });
const FULL = "/artifacts/nouva/artifacts/pempek/index.html?from=ses_1";
const AT_REST = { "/artifacts/about": ok({ ok: true, title: "Pempek Cek Ayu", sha256: "aaa", kind: "html", bytes: 100, pages: [{ path: "artifacts/pempek/index.html", kind: "html" }] }), "/artifacts/check": ok({ ok: true, textElements: 4, findings: [], note: "0", plain: "" }), "/sessions/ses_1/live": ok({ turn: null, jobs: [] }) };
const ANSWERS = { "/artifacts/ids": ok({ ok: true, given: 0, note: "", plain: "" }), "/artifacts/edit-view": ok({ src: "/api/control/preview/artifact/edit?agent=nouva&n=1" }) };

const frame = () => dom.document.querySelector("[data-artifact-frame]") as unknown as HTMLIFrameElement | null;
const press = (selector: string) => (dom.document.querySelector(selector) as unknown as HTMLElement).click();
const reload = () => dom.document.querySelector("[data-artifact-reload]") as unknown as HTMLButtonElement | null;
const edited = (posts: { path: string; body: unknown }[]) => posts.filter((post) => post.path === "/artifacts/edit-view").map((post) => post.body as { channel: string; shown?: string });

function tell(from: unknown, data: unknown) {
  const Message = (dom.window as unknown as { MessageEvent: typeof MessageEvent }).MessageEvent;
  dom.window.dispatchEvent(new Message("message", { data, source: from as never }) as never);
}

async function openEdit(record: { posts: { path: string; body: unknown }[] }): Promise<string> {
  await eventually(() => dom.document.querySelector('[data-mode="edit"]:not([disabled])') !== null, 3_000, "Edit");
  press('[data-mode="edit"]');
  await eventually(() => edited(record.posts).length === 1 && frame()?.getAttribute("data-artifact-frame") === "edit", 4_000, "the frame for editing");
  const channel = edited(record.posts)[0]!.channel;
  await eventually(() => (tell(frame()!.contentWindow, { kind: "ready", count: 2, nrArtifact: channel }), dom.document.querySelector("[data-edit-ready]")?.getAttribute("data-edit-ready") === "2"), 3_000, "ready");
  return channel;
}

test("in Preview, Reload loads the page again from a new address", async () => {
  answer(AT_REST);
  const record = recordPosts(ANSWERS);
  const seen = { before: "", after: "", asked: 0 };
  try {
    await renderPage(FULL, async () => {
      await eventually(() => (frame()?.getAttribute("src") ?? "") !== "" && reload() !== null, 3_000, "Preview");
      seen.before = frame()!.getAttribute("src")!;
      const asked = viewsAsked(record.posts).length;
      press("[data-artifact-reload]");
      await eventually(() => frame()?.getAttribute("src") !== seen.before, 3_000, "the page loaded again");
      seen.after = frame()!.getAttribute("src")!;
      seen.asked = viewsAsked(record.posts).length - asked;
    });
  } finally {
    record.restore();
  }
  expect(seen.asked).toBe(1);
  expect(seen.after).not.toBe(seen.before);
});

test("in Edit, Reload opens the page again through Preview; with words not saved it waits and says why", async () => {
  answer(AT_REST);
  const record = recordPosts(ANSWERS);
  const DRAWN = "<!doctype html><html><body><svg data-mid='c1'><rect/></svg>Rp 2.412.000</body></html>";
  const seen = { waits: false, why: "", preview: "", again: {} as { channel: string; shown?: string }, first: "", after: "" };
  try {
    await renderPage(FULL, async () => {
      seen.first = await openEdit(record);
      tell(frame()!.contentWindow, { kind: "edit", nrArtifact: seen.first, id: "t1", before: ["Pempek asli Palembang"], after: ["Pempek enak"], computed: null });
      await eventually(() => dom.document.querySelector("[data-changes]") !== null, 3_000, "a change");
      seen.waits = reload()!.disabled;
      seen.why = reload()!.getAttribute("title") ?? "";
      tell(frame()!.contentWindow, { kind: "edit", nrArtifact: seen.first, id: "t1", before: ["Pempek asli Palembang"], after: ["Pempek asli Palembang"], computed: null });
      await eventually(() => reload()?.disabled === false, 3_000, "the change taken back");
      press("[data-artifact-reload]");
      await eventually(() => frame()?.getAttribute("data-artifact-frame") === "view", 3_000, "Preview first");
      seen.preview = frame()!.getAttribute("data-artifact-frame")!;
      const channel = viewsAsked(record.posts).at(-1)!.channel;
      await eventually(() => (tell(frame()!.contentWindow, { nrArtifact: channel, kind: "shown", page: "index.html" }), tell(frame()!.contentWindow, { nrArtifact: channel, kind: "snapshot", page: "index.html", html: DRAWN }), edited(record.posts).length === 2), 4_000, "Edit made again from what Preview drew");
      seen.again = edited(record.posts)[1]!;
      await eventually(() => frame()?.getAttribute("data-artifact-frame") === "edit", 3_000, "Edit again");
      seen.after = frame()!.getAttribute("data-artifact-frame")!;
    });
  } finally {
    record.restore();
  }
  expect(seen.waits).toBe(true);
  expect(seen.why).toBe("Save or discard your changes first.");
  expect(seen.preview).toBe("view");
  expect(seen.again.shown).toBe(DRAWN);
  expect(seen.again.channel).not.toBe(seen.first);
  expect(seen.after).toBe("edit");
}, 20_000);

test("the folder of the page is an admin's to open, as the Workspace is: a member who only works with agents has none", async () => {
  const me = WIRE["/auth/me"] as { user: Record<string, unknown> } & Record<string, unknown>;
  const seen = { admin: "", operator: "?" };
  answer(AT_REST);
  await renderPage(FULL, async () => {
    await eventually(() => reload() !== null && dom.document.querySelector("[data-artifact-folder]") !== null, 3_000, "the bar, with the folder");
    seen.admin = dom.document.querySelector("[data-artifact-folder]")!.getAttribute("href") ?? "";
  });
  answer({ ...AT_REST, "/auth/me": ok({ ...me, role: "operator", user: { ...me.user, role: "operator" } }) });
  await renderPage(FULL, async () => {
    await eventually(() => dom.document.querySelector('[data-mode="edit"]') !== null, 3_000, "an operator's bar");
    seen.operator = dom.document.querySelector("[data-artifact-folder]")?.getAttribute("href") ?? "";
  });
  expect(seen).toEqual({ admin: "/dashboard/agents/nouva/workspace?path=workspace%2Fprivate%2Fnouva%2Fartifacts%2Fpempek", operator: "" });
});
