/**
 * What the Update page's first step says of the download, in each state it can be in: with nothing downloaded yet it
 * said "Downloaded, and checked that it is the real one", beside the button that starts the download.
 */

import { expect, test } from "bun:test";
import { answer, renderPage, RESPONSES, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const UPDATE = RESPONSES["/update"] as Record<string, unknown>;
const text = (host: HTMLElement) => (host.querySelector("main")?.textContent ?? "").replace(/\s+/g, " ");

/** The first step's own words, with the download as `state` has it. */
async function firstStep(state: string, received: number): Promise<string> {
  let said = "";
  const of = received > 0 ? { tag: "0.7.10", artifact: "nouride-linux-x64.tar.gz", total: 100 } : { tag: null, artifact: null, total: null };
  answer({ "/update": { status: 200, body: { ...UPDATE, download: { status: state, received, error: null, ...of } } } });
  await renderPage("/update", async (host) => {
    await eventually(() => text(host).includes("Install and restart"), 3_000, "the update's steps");
    said = (host.querySelector("main ol li")?.textContent ?? "").replace(/\s+/g, " ");
  });
  return said;
}

test("before the download it says what it will do, and only a finished one is said to be downloaded", async () => {
  const before = await firstStep("idle", 0);
  expect(before).toContain("Gets the new version, and checks that it is the real one.");
  expect(before).not.toContain("Downloaded");
  expect(await firstStep("paused", 40)).toContain("Paused. Resuming continues where it stopped.");
  expect(await firstStep("ready", 100)).toContain("Downloaded and waiting to be installed.");
});
