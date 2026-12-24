/**
 * A download that stops moving is cut and picked up again, never left "downloading" for ever. A phone's update sat at
 * 0 bytes on a connection that stayed open and sent nothing, and pressing Update again returned the same status. Each
 * test has a short limit of its own: without the watchdog it hangs and fails on that limit.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReleaseDownload } from "../src/download.ts";
import { eventually } from "./wait.ts";

let installDir: string;
beforeEach(() => {
  installDir = mkdtempSync(join(tmpdir(), "nouride-dl-stall-"));
});
afterEach(() => {
  rmSync(installDir, { recursive: true, force: true });
});

const BODY = new Uint8Array(4096).map((_, i) => (i * 13 + 5) % 251);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const LIMIT = 5_000;

type Answer = "never" | "silent" | "half" | "whole" | 404;

/**
 * A `fetch` that answers each call with the next of `answers`, as a real one does about its signal: an abort rejects
 * a request still waiting for headers and errors a body still streaming.
 *   never  — no headers at all
 *   silent — headers with the length, then no bytes
 *   half   — the first half, then no more bytes
 *   whole  — what the Range asks for, to the end (206 from a Range, 200 without)
 */
function server(answers: Answer[]) {
  const calls: { range: string }[] = [];
  const fetchImpl = (async (_url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => {
    const answer = answers[Math.min(calls.length, answers.length - 1)]!;
    const range = init?.headers?.range ?? "";
    calls.push({ range });
    const signal = init?.signal;
    const aborted = () => new DOMException("The operation was aborted.", "AbortError");
    if (answer === "never") {
      return new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(aborted()), { once: true }));
    }
    if (answer === 404) return new Response("not found", { status: 404 });
    const from = Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0);
    const rest = BODY.slice(from);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (answer === "whole") {
          controller.enqueue(rest);
          controller.close();
          return;
        }
        if (answer === "half") controller.enqueue(rest.slice(0, rest.length / 2));
        signal?.addEventListener("abort", () => controller.error(aborted()), { once: true });
      },
    });
    return new Response(stream, {
      status: from > 0 ? 206 : 200,
      headers: { "content-length": String(rest.length) },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function download(fetchImpl: typeof fetch) {
  const dl = new ReleaseDownload();
  const request = { installDir, url: "https://example.invalid/v9.9.9/nouride-linux-x64.tar.gz", tag: "v9.9.9", artifact: "nouride-linux-x64", fetchImpl, stallMs: 100, retryWaitsMs: [0, 0, 0, 0] };
  return { dl, request };
}

describe("an update download that stops moving", () => {
  test("headers, then nothing: the try is cut and the next one brings the file, whole", async () => {
    const net = server(["silent", "whole"]);
    const { dl, request } = download(net.fetchImpl);
    await dl.start(request);
    const done = await dl.settle();
    expect(done.status).toBe("ready");
    expect(net.calls).toHaveLength(2);
    expect(sha(readFileSync(done.path!))).toBe(sha(BODY));
  }, LIMIT);

  test("half, then nothing: the next try asks for the rest with its Range, and the file is whole", async () => {
    const net = server(["half", "whole"]);
    const { dl, request } = download(net.fetchImpl);
    await dl.start(request);
    const done = await dl.settle();
    expect(done.status).toBe("ready");
    expect(net.calls[1]!.range).toBe(`bytes=${BODY.length / 2}-`);
    expect(sha(readFileSync(done.path!))).toBe(sha(BODY));
  }, LIMIT);

  test("a server that never answers: five tries, then failed, with a sentence saying so", async () => {
    const net = server(["never"]);
    const { dl, request } = download(net.fetchImpl);
    await dl.start(request);
    const done = await dl.settle();
    expect(done.status).toBe("failed");
    expect(net.calls).toHaveLength(5);
    expect(done.error).toBe("downloading https://example.invalid/v9.9.9/nouride-linux-x64.tar.gz stopped moving: nothing came for 0 s, 5 tries");
  }, LIMIT);

  test("an address that opens for a while is named without what opens it, whatever went wrong", async () => {
    // A licensed build's address carries its signature in the query, and these sentences reach the journal, a chat and
    // the fleet's reports. `404` answers, `never` stops moving, and a connection that breaks fails.
    const url = "https://builds.example/v9.9.9/nouride-pro-linux-x64.tar.gz?X-Amz-SignedHeaders=host&X-Amz-Signature=0123abcd";
    const broken = (async () => {
      throw new TypeError("the connection was closed");
    }) as unknown as typeof fetch;
    for (const [fetchImpl, said] of [
      [server([404]).fetchImpl, "answered 404"],
      [server(["never"]).fetchImpl, "stopped moving: nothing came for 0 s, 5 tries"],
      [broken, "failed: the connection was closed, 5 tries"],
    ] as const) {
      const { dl, request } = download(fetchImpl);
      await dl.start({ ...request, url });
      expect((await dl.settle()).error).toBe(`downloading https://builds.example/v9.9.9/nouride-pro-linux-x64.tar.gz ${said}`);
    }
  }, LIMIT);

  test("a release that is not there is an answer: one try, failed", async () => {
    const net = server([404]);
    const { dl, request } = download(net.fetchImpl);
    await dl.start(request);
    const done = await dl.settle();
    expect(done.status).toBe("failed");
    expect(net.calls).toHaveLength(1);
    expect(done.error).toBe("downloading https://example.invalid/v9.9.9/nouride-linux-x64.tar.gz answered 404");
  }, LIMIT);

  test("thrown away while it runs, it is over: nothing more is asked, and it does not come back as a failure", async () => {
    // It went on by itself: the cut read as a broken connection, two seconds later the server was asked again, and the
    // page said an update nobody wanted had failed.
    const net = server(["half"]);
    const { dl, request } = download(net.fetchImpl);
    await dl.start({ ...request, stallMs: 60_000 });
    await eventually(() => dl.snapshot().received > 0, 2_000, "the first half on disk");
    expect((await dl.discard()).status).toBe("idle");
    expect(await dl.settle()).toEqual({ status: "idle", received: 0, total: null, tag: null, artifact: null, path: null, error: null });
    expect(net.calls).toHaveLength(1);
  }, LIMIT);

  test("bytes that land as it is thrown away are not counted for what comes next", async () => {
    let pulls = 0;
    const { dl, request } = download((async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(BODY.slice(0, 1024));
          // The second, with the file open: on the wire already, it arrives whatever is decided about it.
          if ((pulls += 1) < 2) return;
          controller.close();
          void dl.discard();
        },
      }, { highWaterMark: 0 });
      return new Response(body, { headers: { "content-length": String(BODY.length) } });
    }) as unknown as typeof fetch);
    await dl.start(request);
    expect(await dl.settle()).toMatchObject({ status: "idle", received: 0, total: null });
    expect(pulls).toBe(2);
  }, LIMIT);

  test("the same release taken again waits until the one thrown away has let go of the file", async () => {
    // Two of them on one file: the first's late answer cut the second's off at the length it had written.
    const ranges: string[] = [];
    let answer = () => {};
    const late = new Promise<void>((resolve) => (answer = resolve));
    const { dl, request } = download((async (_url: string, init?: { headers?: Record<string, string> }) => {
      const range = init?.headers?.range ?? "";
      ranges.push(range);
      if (ranges.length === 1) {
        await late;
        return new Response(BODY.slice(0, 1024), { headers: { "content-length": "1024" } });
      }
      const from = Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0);
      return new Response(BODY.slice(from), { status: from > 0 ? 206 : 200, headers: { "content-length": String(BODY.length - from) } });
    }) as unknown as typeof fetch);
    await dl.start(request);
    await dl.discard();
    await dl.start(request);
    expect(ranges).toHaveLength(1);
    answer();
    const done = await dl.settle();
    expect(done).toMatchObject({ status: "ready", received: BODY.length });
    expect(sha(readFileSync(done.path!))).toBe(sha(BODY));
  }, LIMIT);

  test("another release taken right after is its own, whole, and the one thrown away never asks again", async () => {
    const first = server(["half"]);
    const second = server(["whole"]);
    const asked: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const net = (async (url: string, init?: RequestInit) => {
      asked.push(url.split("/").at(-1)!);
      if (!url.includes("-pro-")) return first.fetchImpl(url, init);
      await held;
      return second.fetchImpl(url, init);
    }) as unknown as typeof fetch;
    const { dl, request } = download(net);
    await dl.start({ ...request, stallMs: 60_000 });
    await eventually(() => dl.snapshot().received > 0, 2_000, "the first half on disk");
    await dl.discard();
    await dl.start({ ...request, url: "https://example.invalid/v9.9.10/nouride-pro-linux-x64.tar.gz", tag: "v9.9.10", artifact: "nouride-pro-linux-x64", stallMs: 60_000 });
    // Its answer waits while the first, had it gone on, would have asked again at once: its pauses are none here.
    let looks = 0;
    await eventually(() => asked.length > 1 && (looks += 1) > 5, 2_000, "the second release asked for");
    release();
    const done = await dl.settle();
    expect(done).toMatchObject({ status: "ready", received: BODY.length, total: BODY.length, tag: "v9.9.10" });
    expect(asked).toEqual(["nouride-linux-x64.tar.gz", "nouride-pro-linux-x64.tar.gz"]);
    expect(sha(readFileSync(done.path!))).toBe(sha(BODY));
  }, LIMIT);

  test("a pause while it waits is still a pause, not a failure, and the next start goes on", async () => {
    const net = server(["half", "whole"]);
    const { dl, request } = download(net.fetchImpl);
    await dl.start({ ...request, stallMs: 60_000 });
    await eventually(() => dl.snapshot().received > 0, 2_000, "the first half on disk");
    expect(dl.pause().status).toBe("paused");
    const paused = await dl.settle();
    expect(paused.status).toBe("paused");
    expect(paused.error).toBeNull();
    await dl.start(request);
    expect((await dl.settle()).status).toBe("ready");
  }, LIMIT);
});
