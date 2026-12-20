/**
 * An artifact's page (`modules/artifacts/artifact.page.tsx`): ids asked by a POST before the frame loads, the width
 * switch, and the edit session: a change heard only from the frame with this load's channel id, never without it or
 * from anything else; a second load making the page for editing again with a new channel; and a save that names the
 * agent and the file from the page's own address, never from a message. The two loads and the asks are
 * `mount-artifact-asks.test.ts`'s.
 */

import { expect, test } from "bun:test";
import { answer, dom, recordPosts, renderPage, useMountHarness, viewsAsked } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const frame = () => dom.document.querySelector("[data-artifact-frame]") as HTMLIFrameElement | null;
const EDIT_SRC = "/api/control/preview/artifact/edit?agent=nova&path=artifacts%2Fshop%2Findex.html&page=1";
const channelsOpened = (posts: { path: string; body: unknown }[]) => posts.filter((post) => post.path === "/artifacts/edit-view").map((post) => (post.body as { channel: string }).channel);

function tell(from: unknown, data: unknown) {
  const Message = (dom.window as unknown as { MessageEvent: typeof MessageEvent }).MessageEvent;
  dom.window.dispatchEvent(new Message("message", { data, source: from as never }) as never);
}

test("ids first by a POST, then the page framed; the phone's width is a switch", async () => {
  const seen: { posts: { path: string; body: unknown }[]; src: string; phone: string; findings: string; sandbox: string; credentialless: boolean } = { posts: [], src: "", phone: "", findings: "", sandbox: "", credentialless: false };
  answer({ "/artifacts/check?agent=nova&path=artifacts%2Fshop%2Findex.html": ok({ ok: true, textElements: 3, findings: ["A <canvas> is drawn by a script."], note: "1", plain: "" }) });
  const record = recordPosts({ "/artifacts/ids": ok({ ok: true, given: 3, note: "3", plain: "Ready to edit." }) });
  await renderPage("/artifacts/nova/artifacts/shop/index.html", async (host) => {
    await eventually(() => frame() !== null, 3_000, "the frame");
    seen.src = frame()!.getAttribute("src")!;
    seen.sandbox = frame()!.getAttribute("sandbox")!;
    seen.credentialless = frame()!.hasAttribute("credentialless");
    (host.querySelector('[data-width="phone"]') as HTMLButtonElement).click();
    // The frame's box is a phone's width, and the frame fills it.
    await eventually(() => frame()!.parentElement!.style.width === "390px", 2_000, "the phone's width");
    seen.phone = `${frame()!.parentElement!.style.width} ${frame()!.style.width}`;
    await eventually(() => host.querySelector("[data-check-findings]") !== null, 2_000, "the check's findings");
    seen.findings = host.querySelector("[data-check-findings]")!.textContent ?? "";
  });
  record.restore();
  seen.posts = record.posts;
  expect(seen.posts[0]).toMatchObject({ path: "/artifacts/ids", body: { agent: "nova", path: "artifacts/shop/index.html" } });
  // The frame holds no cookie of the dashboard's, so the page asks for its address, and the frame is given only that.
  expect(viewsAsked(seen.posts)).toEqual([{ agent: "nova", path: "artifacts/shop/index.html", channel: expect.stringMatching(/^[a-z0-9]{24}$/) }]);
  expect(seen.posts.findIndex((post) => post.path === "/artifacts/view")).toBeGreaterThan(0);
  expect(seen.src).toMatch(/^\/artifact\/[0-9a-f]{64}\/index\.html$/);
  expect(seen.sandbox).toBe("allow-scripts allow-downloads");
  expect(seen.credentialless).toBe(true);
  expect(seen.phone).toBe("390px 100%");
  expect(seen.findings).toContain("1 thing the check found");
  expect(seen.findings).toContain("A <canvas> is drawn by a script.");
});

test("while the ids are being given, no address is asked and nothing is framed: the page loads with its ids", async () => {
  // Preview's markup is what Edit opens on, so a page framed before its ids were written would be edited without them.
  answer({ "/artifacts/ids": { status: 200, body: {}, hold: true }, "/artifacts/about": ok({ title: "Shop front", sha256: "aaa", kind: "html", bytes: 100, pages: [{ path: "artifacts/shop/index.html", kind: "html" }], agent: "nova", path: "artifacts/shop/index.html" }) });
  const record = recordPosts();
  const seen = { asked: [] as string[], framed: true };
  await renderPage("/artifacts/nova/artifacts/shop/index.html", async (host) => {
    // The title is read beside the ids: once it is drawn, an address asked without waiting would have been asked too.
    await eventually(() => host.querySelector("[data-artifact-bar]")?.textContent?.includes("Shop front") === true, 3_000, "the page's title");
    seen.asked = record.posts.map((post) => post.path);
    seen.framed = frame() !== null;
  });
  record.restore();
  expect(seen.asked).toEqual(["/artifacts/ids"]);
  expect(seen.framed).toBe(false);
});

test("editing: a change is heard only from the frame with its channel; a second load makes the page again; the save names the page's own file", async () => {
  const seen = { counted: [] as string[], channels: [] as string[], sandbox: "" };
  answer({ "/artifacts/check?agent=nova&path=artifacts%2Fshop%2Findex.html": ok({ ok: true, textElements: 3, findings: [], note: "0", plain: "" }) });
  const record = recordPosts({ "/artifacts/ids": ok({ ok: true, given: 0, note: "", plain: "" }), "/artifacts/edit-view": ok({ src: EDIT_SRC }), "/artifacts/edit": ok({ ok: true, saved: ["abc123"], sha256: "saved", logged: true, note: "1 saved", plain: "Saved 1." }) });
  await renderPage("/artifacts/nova/artifacts/shop/index.html", async (host) => {
    await eventually(() => host.querySelector('[data-mode="edit"]:not([disabled])') !== null, 3_000, "Edit");
    (host.querySelector('[data-mode="edit"]') as HTMLButtonElement).click();
    await eventually(() => frame()?.getAttribute("data-artifact-frame") === "edit", 4_000, "the frame for editing");
    expect(frame()!.getAttribute("src")).toBe(EDIT_SRC);
    const channel = channelsOpened(record.posts).at(-1)!;
    seen.channels.push(channel);
    seen.sandbox = frame()!.getAttribute("sandbox")!;
    frame()!.dispatchEvent(new (dom.window as unknown as { Event: typeof Event }).Event("load"));
    const win = frame()!.contentWindow;
    const edit = { kind: "edit", id: "abc123", before: ["Fresh bread"], after: ["Warm bread"], computed: null };
    // The frame's script says it started, and how many elements it made editable.
    // Told again until it is heard: the frame is drawn a moment before the page listens to it.
    await eventually(() => (tell(win, { kind: "ready", count: 5, nrArtifact: channel }), host.querySelector("[data-edit-ready]")?.getAttribute("data-edit-ready") === "5"), 2_000, "ready");
    // No channel, another channel, another source: none is heard. Each its own element, so one heard would count.
    tell(win, { ...edit, id: "bad001" });
    tell(win, { ...edit, id: "bad002", nrArtifact: "x".repeat(24) });
    tell({}, { ...edit, id: "bad003", nrArtifact: channel });
    tell(win, { ...edit, nrArtifact: channel, agent: "other", path: "../x.html" });
    await eventually(() => host.querySelector("[data-changes]") !== null, 2_000, "the change");
    seen.counted.push(host.querySelector("[data-changes]")!.getAttribute("data-changes")!);
    (host.querySelector("[data-save]") as HTMLButtonElement).click();
    await eventually(() => record.posts.some((post) => post.path === "/artifacts/edit"), 2_000, "the save");
    // Edit again, then the frame loads a second time: the page is made again with a new channel, its changes dropped.
    await eventually(() => host.querySelector('[data-mode="edit"]:not([disabled])') !== null, 2_000, "Edit again");
    (host.querySelector('[data-mode="edit"]') as HTMLButtonElement).click();
    await eventually(() => channelsOpened(record.posts).length === 2, 4_000, "editing again");
    const again = channelsOpened(record.posts)[1]!;
    await eventually(() => frame()?.getAttribute("data-artifact-frame") === "edit", 2_000, "the frame for editing again");
    frame()!.dispatchEvent(new (dom.window as unknown as { Event: typeof Event }).Event("load"));
    await eventually(() => (tell(frame()!.contentWindow, { ...edit, nrArtifact: again }), host.querySelector("[data-changes]") !== null), 2_000, "a change");
    frame()!.dispatchEvent(new (dom.window as unknown as { Event: typeof Event }).Event("load"));
    await eventually(() => channelsOpened(record.posts).length === 3, 2_000, "a new channel");
    await eventually(() => host.querySelector("[data-changes]") === null, 2_000, "the changes dropped");
    seen.counted.push("none");
    seen.channels.push(again, channelsOpened(record.posts)[2]!);
  });
  record.restore();
  expect(seen.sandbox).toBe("allow-scripts allow-downloads");
  expect(seen.counted).toEqual(["1", "none"]);
  expect(new Set(seen.channels).size).toBe(3);
  for (const channel of seen.channels) expect(channel).toMatch(/^[a-z0-9]{24}$/);
  expect(record.posts.find((post) => post.path === "/artifacts/edit")).toMatchObject({ body: { agent: "nova", path: "artifacts/shop/index.html", edits: [{ id: "abc123", before: ["Fresh bread"], after: ["Warm bread"] }] } });
});
