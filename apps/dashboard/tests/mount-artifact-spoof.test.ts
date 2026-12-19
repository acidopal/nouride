/**
 * What the dashboard's listener for an artifact's frame (`use-editing.ts`) does with a message it should not hear: a
 * message with Preview's channel (the one the page's own script can read), one from another window than the frame's,
 * and one with a wrong, missing or earlier load's channel add no ask row, hold no edit, and change nothing the bar
 * shows, whatever kind they claim. The same messages from the frame with the current Edit channel are heard, so the
 * silence is not a listener that hears nothing.
 */

import { beforeEach, expect, test } from "bun:test";
import { answer, dom, recordPosts, renderPage, useMountHarness, viewsAsked } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
beforeEach(() => dom.localStorage.clear());

const ok = (body: unknown) => ({ status: 200, body });
const FULL = "/artifacts/nouva/artifacts/pempek/index.html?from=ses_1";
const AT_REST = {
  "/artifacts/about": ok({ ok: true, title: "Pempek Cek Ayu", sha256: "aaa", kind: "html", bytes: 100, pages: [{ path: "artifacts/pempek/index.html", kind: "html" }] }),
  "/artifacts/check": ok({ ok: true, textElements: 4, findings: [], note: "0", plain: "" }),
  "/sessions/ses_1/live": ok({ turn: null, jobs: [] }),
};
const ANSWERS = {
  "/artifacts/ids": ok({ ok: true, given: 0, note: "", plain: "" }),
  "/artifacts/edit-view": ok({ src: "/api/control/preview/artifact/edit?agent=nova&n=1" }),
  "/artifacts/edit": ok({ ok: true, saved: ["t1"], sha256: "saved", logged: true, note: "1 saved", plain: "Saved 1." }),
};

type Posts = { path: string; body: unknown }[];
type Page = { preview: string; channel: string };
const frame = () => dom.document.querySelector("[data-artifact-frame]") as unknown as HTMLIFrameElement;
const win = () => frame().contentWindow;
const rows = () => dom.document.querySelectorAll("[data-ask-row]").length;
const changes = () => dom.document.querySelector("[data-changes]")?.getAttribute("data-changes") ?? null;
const ready = () => dom.document.querySelector("[data-edit-ready]")?.getAttribute("data-edit-ready") ?? null;
const press = (selector: string) => (dom.document.querySelector(selector) as unknown as HTMLElement).click();
const opened = (posts: Posts) => posts.filter((post) => post.path === "/artifacts/edit-view").map((post) => (post.body as { channel: string }).channel);

function tell(from: unknown, data: unknown) {
  const Message = (dom.window as unknown as { MessageEvent: typeof MessageEvent }).MessageEvent;
  dom.window.dispatchEvent(new Message("message", { data, source: from as never }) as never);
}

const ask = (channel: unknown, ref: string) => ({ kind: "ask", nrArtifact: channel, ref, id: "t1", tag: "h1", words: "Kopi Senja", label: "", within: "", withinId: null });
const edit = (channel: unknown, id: string) => ({ kind: "edit", nrArtifact: channel, id, before: ["Fresh"], after: ["Warm"], computed: null });
/** Every kind the listener knows, one message each. */
const everyKind = (channel: unknown) => [
  ask(channel, "r0"),
  edit(channel, "t1"),
  { kind: "ready", nrArtifact: channel, count: 99 },
  { kind: "broken", nrArtifact: channel, id: "t1" },
  { kind: "computed", nrArtifact: channel, id: "t1", script: "document.title" },
];

/** What a person could see the dashboard having done. */
const effects = (posts: Posts) => ({
  rows: rows(),
  changes: changes(),
  ready: ready(),
  broken: dom.document.body.textContent?.includes("Only words can be changed here") === true,
  computed: dom.document.querySelector("[data-computed-note]") !== null,
  saved: posts.some((post) => post.path === "/artifacts/edit"),
});

const SILENT = { rows: 0, changes: null, ready: "5", broken: false, computed: false, saved: false };

/** Edit opened on the page, its script heard (ready 2), and the channels: Preview's, this load's. */
async function openEdit(record: { posts: Posts }, count = 1): Promise<Page> {
  await eventually(() => dom.document.querySelector('[data-mode="edit"]:not([disabled])') !== null, 3_000, "Edit");
  const preview = viewsAsked(record.posts)[0]!.channel;
  press('[data-mode="edit"]');
  await eventually(() => opened(record.posts).length === count && frame()?.getAttribute("data-artifact-frame") === "edit", 4_000, "the frame for editing");
  const channel = opened(record.posts).at(-1)!;
  await eventually(() => (tell(win(), { kind: "ready", count: 2, nrArtifact: channel }), ready() === "2"), 3_000, "ready");
  return { preview, channel };
}

/** The listener has dealt with every message told so far: one it hears (a new count) shows, and it is applied after them in order. */
const settled = (channel: string) => eventually(() => (tell(win(), { kind: "ready", nrArtifact: channel, count: 5 }), ready() === "5"), 3_000, "the count of the message heard last");

/** `run` on a page in Edit, then what the dashboard did (`endsEdit`: the run saves, which leaves Edit). */
async function inEdit(run: (page: Page, record: { posts: Posts }) => Promise<void> | void, endsEdit = false) {
  answer(AT_REST);
  const record = recordPosts(ANSWERS);
  let seen: ReturnType<typeof effects> | undefined;
  try {
    await renderPage(FULL, async () => {
      await eventually(() => dom.document.querySelector("[data-page-chat]") !== null, 3_000, "the chat");
      const page = await openEdit(record);
      await run(page, record);
      if (!endsEdit) await settled(page.channel);
      seen = effects(record.posts);
    });
  } finally {
    record.restore();
  }
  return seen!;
}

test("Preview's channel, which the page's own script holds, makes no kind of message act", async () => {
  const seen = await inEdit(({ preview }) => {
    for (const message of everyKind(preview)) tell(win(), message);
  });
  expect(seen).toEqual(SILENT);
});

test("the right channel from another window than the frame's acts on nothing", async () => {
  const seen = await inEdit(({ channel }) => {
    for (const message of everyKind(channel)) {
      tell({}, message);
      tell(null, message);
      tell(dom.window, message);
    }
  });
  expect(seen).toEqual(SILENT);
});

test("a wrong, a missing or a non-string channel acts on nothing", async () => {
  const seen = await inEdit(() => {
    for (const channel of ["z".repeat(24), "", undefined, null, 5, { x: 1 }]) for (const message of everyKind(channel)) tell(win(), message);
  });
  expect(seen).toEqual(SILENT);
});

test("an earlier load of Edit's channel acts on nothing once Edit is opened again", async () => {
  answer(AT_REST);
  const record = recordPosts(ANSWERS);
  let seen: ReturnType<typeof effects> | undefined;
  let channels: string[] = [];
  try {
    await renderPage(FULL, async () => {
      await eventually(() => dom.document.querySelector("[data-page-chat]") !== null, 3_000, "the chat");
      const first = await openEdit(record);
      press('[data-mode="preview"]');
      await eventually(() => frame()?.getAttribute("data-artifact-frame") !== "edit", 3_000, "Preview");
      const second = await openEdit(record, 2);
      channels = [first.channel, second.channel];
      for (const message of everyKind(first.channel)) tell(win(), message);
      await settled(second.channel);
      seen = effects(record.posts);
    });
  } finally {
    record.restore();
  }
  expect(channels[0]).not.toBe(channels[1]);
  expect(seen).toEqual(SILENT);
});

test("the same messages from the frame with the current channel are heard: the ask is a row, the edit is held and saved", async () => {
  const heard = { rows: 0, changes: "", ready: "" };
  const seen = await inEdit(async ({ channel }, record) => {
    await eventually(() => (tell(win(), ask(channel, "r0")), rows() === 1), 3_000, "the row");
    await eventually(() => (tell(win(), edit(channel, "t1")), changes() === "1"), 3_000, "the change");
    tell(win(), { kind: "ready", nrArtifact: channel, count: 7 });
    await eventually(() => ready() === "7", 3_000, "a new count");
    Object.assign(heard, { rows: rows(), changes: changes(), ready: ready() });
    press("[data-save]");
    await eventually(() => record.posts.some((post) => post.path === "/artifacts/edit"), 3_000, "the save");
  }, true);
  expect(heard).toEqual({ rows: 1, changes: "1", ready: "7" });
  expect(seen).toMatchObject({ rows: 1, saved: true });
});
