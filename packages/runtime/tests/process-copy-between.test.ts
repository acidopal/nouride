/**
 * One agent's file or folder copied into another's (`process-copy-between.ts`): what goes and what stays, when what
 * stood there is written over, and that each side is touched only as its own agent.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runAgentCommandsThrough } from "../src/process-agents.ts";
import { mayBeOwners, processesSaying, sayingInPs } from "../src/process-commands.ts";
import { copyBetween, filesAt, kindAt, kindsAt, namesAt, type AgentPlace } from "../src/process-copy-between.ts";
import { eventually } from "./wait.ts";

let dir: string;
const root = (agent: string) => join(dir, "private", agent);
const place = (agent: string, path: string): AgentPlace => ({ agent, under: root(agent), path });
const put = (agent: string, path: string, words: string | Uint8Array) => {
  mkdirSync(dirname(join(root(agent), path)), { recursive: true });
  writeFileSync(join(root(agent), path), words);
};
const read = (agent: string, path: string) => readFileSync(join(root(agent), path), "utf8");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nouride-copy-"));
  for (const agent of ["nouva", "nestor"]) mkdirSync(root(agent), { recursive: true });
});
afterEach(() => {
  runAgentCommandsThrough(null);
  rmSync(dir, { recursive: true, force: true });
});

describe("a file", () => {
  test("goes to the same place in the other's folder, its folders made on the way, both its owner's alone", async () => {
    put("nouva", "notes/launch.md", "Friday\n");
    expect(await copyBetween({ from: place("nouva", "notes/launch.md"), to: place("nestor", "notes/launch.md"), replace: false })).toEqual({ files: 1, bytes: 7 });
    expect(read("nestor", "notes/launch.md")).toBe("Friday\n");
    expect(statSync(join(root("nestor"), "notes/launch.md")).mode & 0o777).toBe(0o600);
    expect(statSync(join(root("nestor"), "notes")).mode & 0o777).toBe(0o700);
    // Two files from then on: neither reaches the other.
    put("nouva", "notes/launch.md", "Monday\n");
    expect(read("nestor", "notes/launch.md")).toBe("Friday\n");
  });

  test("one of that name there is written over only where that was said", async () => {
    put("nouva", "launch.md", "new");
    put("nestor", "launch.md", "his own");
    const ask = { from: place("nouva", "launch.md"), to: place("nestor", "launch.md") };
    expect(await copyBetween({ ...ask, replace: false })).toEqual({ why: "exists", file: "launch.md" });
    expect(read("nestor", "launch.md")).toBe("his own");
    expect(await copyBetween({ ...ask, replace: true })).toEqual({ files: 1, bytes: 3 });
    expect(read("nestor", "launch.md")).toBe("new");
  });

  test("a link is no file to copy, nor one on the way to it, and nothing there is said as that", async () => {
    writeFileSync(join(dir, "secret"), "the daemon's");
    symlinkSync(join(dir, "secret"), join(root("nouva"), "linked"));
    symlinkSync(dir, join(root("nouva"), "out"));
    const to = place("nestor", "got");
    expect(await copyBetween({ from: place("nouva", "linked"), to, replace: true })).toEqual({ why: "unreadable" });
    expect(await copyBetween({ from: place("nouva", "out/secret"), to, replace: true })).toEqual({ why: "unreadable", file: "out/secret" });
    expect(await copyBetween({ from: place("nouva", "none"), to, replace: true })).toEqual({ why: "missing" });
    expect(existsSync(join(root("nestor"), "got"))).toBe(false);
  });
});

describe("a folder", () => {
  const profile = "browser/profiles/x";
  beforeEach(() => {
    put("nouva", `${profile}/Local State`, "{}");
    for (let n = 0; n < 20; n++) put("nouva", `${profile}/Default/Storage/${n}/data`, `row ${n}`);
    put("nouva", `${profile}/Default/Cache/big`, "cached");
    symlinkSync("workspace-1234", join(root("nouva"), profile, "SingletonLock"));
  });

  test("goes whole, but for what was left out by name and for links, and is private to the one that got it", async () => {
    const done = await copyBetween({ from: place("nouva", profile), to: place("nestor", profile), replace: false, pick: (files) => files.filter((file) => !file.includes("/Cache/")) });
    expect(done).toEqual({ files: 21, bytes: 2 + 10 * 5 + 10 * 6 });
    expect(read("nestor", `${profile}/Default/Storage/19/data`)).toBe("row 19");
    expect(readdirSync(join(root("nestor"), profile)).sort()).toEqual(["Default", "Local State"]);
    expect(readdirSync(join(root("nestor"), profile, "Default"))).toEqual(["Storage"]);
    expect(statSync(join(root("nestor"), profile)).mode & 0o777).toBe(0o700);
    // Nothing of the making is left beside it.
    expect(readdirSync(join(root("nestor"), "browser/profiles"))).toEqual(["x"]);
  });

  test("one there is replaced whole, never mixed with the new one, and only where that was said", async () => {
    put("nestor", `${profile}/Default/Cookies`, "his own sign-in");
    const ask = { from: place("nouva", profile), to: place("nestor", profile) };
    expect(await copyBetween({ ...ask, replace: false })).toEqual({ why: "exists" });
    expect(read("nestor", `${profile}/Default/Cookies`)).toBe("his own sign-in");
    expect(readdirSync(join(root("nestor"), "browser/profiles"))).toEqual(["x"]);

    // Left by one that was cut short: neither is taken for a part of this one.
    put("nestor", "browser/profiles/.x.new/Default/half", "half");
    put("nestor", "browser/profiles/.x.old/Default/older", "older");
    expect(await copyBetween({ ...ask, replace: true })).toMatchObject({ files: 22 });
    expect(existsSync(join(root("nestor"), profile, "Default/Cookies"))).toBe(false);
    expect(existsSync(join(root("nestor"), profile, "Default/half"))).toBe(false);
    expect(readdirSync(join(root("nestor"), "browser/profiles"))).toEqual(["x"]);
  });

  describe("into one that stands, by its parts", () => {
    const parts = ["Default/Cookies", "Default/Storage", "Default/Worker"];
    const ask = () => ({ from: place("nouva", profile), to: place("nestor", profile), replace: true, parts, pick: (files: string[]) => files.filter((file) => /^Default\/(?:Cookies$|Storage\/)/.test(file)) });
    beforeEach(() => {
      put("nouva", `${profile}/Default/Cookies`, "new");
      put("nestor", `${profile}/Default/Cookies`, "old");
      put("nestor", `${profile}/Default/Storage/of the old one/data`, "old");
      put("nestor", `${profile}/Default/Worker/script`, "old");
      put("nestor", `${profile}/Default/Preferences`, "his own");
      put("nestor", `${profile}/Local State`, "his own");
    });

    test("those take the place of its own, one the copy has none of goes, and the rest of it stays", async () => {
      expect(await copyBetween(ask())).toMatchObject({ files: 21 });
      expect([read("nestor", `${profile}/Default/Cookies`), read("nestor", `${profile}/Default/Storage/19/data`)]).toEqual(["new", "row 19"]);
      expect([existsSync(join(root("nestor"), profile, "Default/Worker")), readdirSync(join(root("nestor"), profile, "Default/Storage")).includes("of the old one")]).toEqual([false, false]);
      expect([read("nestor", `${profile}/Default/Preferences`), read("nestor", `${profile}/Local State`)]).toEqual(["his own", "his own"]);
      expect(readdirSync(join(root("nestor"), "browser/profiles"))).toEqual(["x"]);
    });

    test("where none stands the copy is all there is, and it is not put over a file", async () => {
      rmSync(join(root("nestor"), "browser"), { recursive: true });
      expect(await copyBetween(ask())).toMatchObject({ files: 21 });
      expect(readdirSync(join(root("nestor"), profile, "Default")).sort()).toEqual(["Cookies", "Storage"]);
    });

    test.skipIf(process.getuid?.() === 0)("one that does not go in leaves it as it was", async () => {
      // Its cookies are swapped first, then a part whose folder may not be written.
      chmodSync(join(root("nestor"), profile, "Default/Storage"), 0o500);
      const deep = { ...ask(), parts: ["Default/Cookies", "Default/Storage/19"], pick: (files: string[]) => files.filter((file) => /^Default\/(?:Cookies$|Storage\/19\/)/.test(file)) };
      expect(await copyBetween(deep)).toEqual({ why: "unwritable" });
      chmodSync(join(root("nestor"), profile, "Default/Storage"), 0o700);
      expect([read("nestor", `${profile}/Default/Cookies`), read("nestor", `${profile}/Default/Storage/of the old one/data`), read("nestor", `${profile}/Default/Preferences`)]).toEqual(["old", "old", "his own"]);
      expect(readdirSync(join(root("nestor"), profile, "Default/Storage"))).toEqual(["of the old one"]);
    });
  });

  test("a file larger than a batch holds goes too", async () => {
    const large = new Uint8Array(33 * 1024 * 1024).fill(7);
    put("nouva", `${profile}/Default/large`, large);
    expect(await copyBetween({ from: place("nouva", profile), to: place("nestor", profile), replace: false })).toMatchObject({ files: 23 });
    expect(statSync(join(root("nestor"), profile, "Default/large")).size).toBe(large.length);
  });

  test("where a folder on the way is a file of theirs, nothing is written and the file stays", async () => {
    put("nestor", "browser", "a note of that name");
    expect(await copyBetween({ from: place("nouva", profile), to: place("nestor", profile), replace: true })).toMatchObject({ why: "unwritable" });
    expect(read("nestor", "browser")).toBe("a note of that name");
    expect(readdirSync(root("nestor"))).toEqual(["browser"]);
  });

  test("more files than a copy may hold is said, and nothing is copied", async () => {
    const many = Array.from({ length: 5_001 }, (_, n) => `f${n}`);
    expect(await copyBetween({ from: place("nouva", profile), to: place("nestor", profile), replace: false, pick: () => many })).toEqual({ why: "too-many" });
    expect(existsSync(join(root("nestor"), "browser"))).toBe(false);
  });
});

test("what is at a place is told by its agent, a link as neither", async () => {
  put("nouva", "a/file", "x");
  symlinkSync("a", join(root("nouva"), "link"));
  expect(await Promise.all(["a", "a/file", "none", "link"].map((path) => kindAt(place("nouva", path))))).toEqual(["folder", "file", "missing", "other"]);
  // Several at once, of two agents, in the order they were asked for.
  put("nestor", "b", "y");
  expect(await kindsAt([place("nestor", "b"), place("nouva", "a"), place("nestor", "a"), place("nouva", "link")])).toEqual(["file", "folder", "missing", "other"]);
  expect(await kindsAt([])).toEqual([]);
});

test("the files of a folder are told by their paths in it, a link left out; or why they cannot be", async () => {
  put("nouva", "a/file", "x");
  put("nouva", "a/.hidden/one", "x");
  symlinkSync("file", join(root("nouva"), "a/linked"));
  expect(((await filesAt(place("nouva", "a"))) as string[]).sort()).toEqual([".hidden/one", "file"]);
  expect(await filesAt(place("nouva", "none"))).toEqual({ why: "unreadable" });
});

test("the names in a folder are told by its agent, and none where there is no folder", async () => {
  put("nouva", "a/file", "x");
  put("nouva", "a/.hidden/one", "x");
  expect((await namesAt(place("nouva", "a"))).sort()).toEqual([".hidden", "file"]);
  expect([await namesAt(place("nouva", "none")), await namesAt(place("nouva", "a/file"))]).toEqual([[], []]);
});

test("read as the agent that has it, written as the one that gets it, and nothing as the daemon", async () => {
  // In the helper's place: a client that notes whom each command is for, then does it.
  const log = join(dir, "log");
  const client = join(dir, "client.ts");
  const src = join(import.meta.dir, "../src");
  writeFileSync(
    client,
    `import { appendFileSync } from "node:fs";
import { readUnder } from "${src}/process-read-under.ts";
import { writeUnder } from "${src}/process-write-under.ts";
const [what, agent, ...rest] = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, \`\${what} \${agent} \${rest.join(" ").replace(/\\s+/g, " ")}\\n\`);
const value = (flag: string) => rest[rest.indexOf(flag) + 1]!;
if (what === "exec") {
  process.exit(await Bun.spawn(rest, { stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exited);
} else if (what === "get") {
  for (const one of await readUnder(agent!, { under: value("--under"), paths: rest.slice(rest.indexOf("--") + 1), maxBytes: Number(value("--max-bytes")) })) {
    process.stdout.write("bytes" in one ? \`ok \${one.bytes.length}\\n\` : \`no \${one.why}\\n\`);
    if ("bytes" in one) process.stdout.write(one.bytes);
  }
} else {
  const wrote = await writeUnder(agent!, { under: value("--under"), at: "", ...(rest.includes("--make") ? { make: value("--make") } : {}), name: value("--name"), mode: 0o600, replace: rest.includes("--replace"), maxBytes: Number(value("--max-bytes")) }, Bun.stdin.stream());
  process.exit("written" in wrote ? 0 : 17);
}
`,
  );
  const run = (what: string, agent: string | null, args: readonly string[]) => [process.execPath, client, what, agent ?? "the daemon", ...args];
  runAgentCommandsThrough({ prefix: (agent) => run("exec", agent, []), put: () => ["false"], putUnder: (agent, args) => run("put", agent, args), getUnder: (agent, args) => run("get", agent, args) });
  put("nouva", "browser/profiles/x/Default/Cookies", "signed in");
  put("nestor", "browser/profiles/x/Default/Cookies", "his own");

  expect(await copyBetween({ from: place("nouva", "browser/profiles/x"), to: place("nestor", "browser/profiles/x"), replace: true })).toEqual({ files: 1, bytes: 9 });
  expect(read("nestor", "browser/profiles/x/Default/Cookies")).toBe("signed in");
  const lines = readFileSync(log, "utf8").trim().split("\n");
  expect(lines.length).toBeGreaterThan(4);
  for (const line of lines) {
    const [what, agent] = line.split(" ");
    // Each names its own agent's folder and never the other's.
    expect(line).toContain(root(agent!));
    expect(line).not.toContain(root(agent === "nouva" ? "nestor" : "nouva"));
    expect(["nouva", "nestor"]).toContain(agent!);
    if (what === "get") expect(agent).toBe("nouva");
    if (what === "put") expect(agent).toBe("nestor");
  }
  expect(lstatSync(join(root("nestor"), "browser/profiles/x")).isDirectory()).toBe(true);
}, 20_000);

describe("the processes that name a flag", () => {
  test("each with its value, a value with spaces whole", async () => {
    const profile = join(dir, "a profile");
    const proc = Bun.spawn(["sh", "-c", "sleep 30; true", "sh", "--headless", `--user-data-dir=${profile}`, "--no-sandbox"], { stdout: "ignore", stderr: "ignore" });
    try {
      await eventually(() => processesSaying("--user-data-dir").some((one) => one.pid === proc.pid && one.value === profile), 4_000, "the process to be found by its flag");
      // And who runs it, where the system lists that.
      if (process.platform === "linux") expect(processesSaying("--user-data-dir").find((one) => one.pid === proc.pid)?.uid).toBe(process.getuid!());
    } finally {
      proc.kill("SIGKILL");
      await proc.exited;
    }
    expect(processesSaying("--user-data-dir").some((one) => one.value === profile)).toBe(false);
  });

  test("one is a folder's owner's where its user, root or this process's own runs it, or nobody can say who does", () => {
    expect([process.getuid!(), 0, undefined].map((uid) => mayBeOwners({ uid }, dir))).toEqual([true, true, true]);
    expect(mayBeOwners({ uid: 4_000_000 }, dir)).toBe(false);
    expect(mayBeOwners({ uid: 4_000_000 }, join(dir, "no such folder"))).toBe(true);
  });

  test("and in a listing of macOS's", () => {
    const listing = [
      "  410     1   410 Ss   Sun Dec 13 14:00:00 2026 /Applications/Chromium.app/Contents/MacOS/Chromium --no-first-run --user-data-dir=/Users/x/my work/profiles/x --headless about:blank",
      "  411   410   410 S    Sun Dec 13 14:00:00 2026 /Applications/Chromium.app/Chromium Helper --type=gpu-process",
      "  412     1   412 Ss   Sun Dec 13 14:00:00 2026 chrome --user-data-dir=/profile",
    ].join("\n");
    expect(sayingInPs(listing, "--user-data-dir")).toEqual([{ pid: 410, value: "/Users/x/my work/profiles/x" }, { pid: 412, value: "/profile" }]);
  });
});
