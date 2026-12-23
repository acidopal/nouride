/**
 * What the Helpers page says of a command that ended, read from the turns the daemon really wrote (`job-rows.ts`): its
 * agent's own words about it, which went to a chat; whether somebody should still look; and whose question is open. The
 * same rules over every shape of a row are `web/job-rows.test.ts`.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { tempDir } from "../helpers.ts";
import { jobPageOf, jobRowOf } from "../job-pages.ts";
import { eventually } from "../wait.ts";
import { cleanUp, daemon, lastUser, replies, say, type Daemon } from "./ask-bench.ts";

afterEach(cleanUp);

const rowOf = (d: Daemon, id: string) => jobRowOf(d.bench, d.jobs, id);
/** A command of nouva's in the background, reporting to the chat. */
const run = (d: Daemon, script: string) =>
  d.jobs.start({ agentId: "nouva", gatewayId: "telegram:main", chatId: "chat-1", argv: ["sh", "-c", script], sandbox: { cwd: tempDir("job-told"), env: { PATH: process.env.PATH ?? "" } } });

describe("a command that ended", () => {
  test("its row says what its agent said of it, the opening alone; its page, all of it and the last lines it printed", async () => {
    const d = await daemon({
      answer: (_who, body) => {
        const asked = lastUser(body);
        if (!asked.includes("[System event")) return { text: "Oke." };
        return { text: asked.includes("built 12 pages") ? "## Build\n\nThe site is built: **12 pages**, none broken.\n\nThe links were checked too." : "The other one is done." };
      },
    });
    // Two at once in one chat, each with a wake-up and an answer of its own.
    const [built, other] = [run(d, "echo reading; echo built 12 pages"), run(d, "echo nothing here")];
    await eventually(() => replies(d.gateway).length === 2, 8_000, "both told");
    expect((await rowOf(d, built.id)).told).toBe("The site is built: 12 pages, none broken.");
    expect((await rowOf(d, other.id)).told).toBe("The other one is done.");
    const page = await jobPageOf(d.bench, d.jobs, built.id);
    expect(page).toMatchObject({ steps: [], told: "## Build\n\nThe site is built: **12 pages**, none broken.\n\nThe links were checked too.", printed: "reading\nbuilt 12 pages" });
  });

  test("one that failed is to be looked at until somebody writes in its chat: not when its agent does, nor on a command the daemon answers", async () => {
    const d = await daemon({ answer: () => ({ text: "Noted." }) });
    const job = run(d, "echo no such host; exit 3");
    await eventually(() => replies(d.gateway).includes("Noted."), 8_000, "its agent's word on it");
    expect(await rowOf(d, job.id)).toMatchObject({ status: "failed", exitCode: 3, look: true, told: "Noted." });

    const told = replies(d.gateway).length;
    say(d.gateway, "/status", "m1");
    await eventually(() => replies(d.gateway).length > told, 8_000, "the daemon's own answer");
    expect((await rowOf(d, job.id)).look).toBe(true);

    say(d.gateway, "kenapa gagal?", "m2");
    await eventually(() => replies(d.gateway).length > told + 1, 8_000, "the agent's answer");
    expect((await rowOf(d, job.id)).look).toBeUndefined();
  });
});
