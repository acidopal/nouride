//! A person's folder given to an agent and taken back (`folders.rs`), against the real binary, as root, with real
//! users: a person with a 0750 home, the agent's own user, and a third user in the person's group. Each right is
//! proven by doing it as that user, not by reading the ACL back.
//!
//! Run where they can be: a Linux container as root (`packages/isolation/scripts/test-root.sh`). Anywhere else they
//! say so and pass nothing.

#![cfg(target_os = "linux")]

use std::fs;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::os::unix::net::UnixListener;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::OnceLock;
use std::thread;

const BIN: &str = env!("CARGO_BIN_EXE_nouride-run");
/// The capabilities `nouride-run@.service` gives the helper, and all it runs with here (`HELPER_CAPS` in escape.rs).
const HELPER_CAPS: &str = "-all,+setuid,+setgid,+chown,+fowner,+fsetid,+dac_override,+dac_read_search,+kill,+sys_ptrace,+sys_admin,+sys_chroot";
const SERVICE: &str = "nrfsvc";
const PERSON: &str = "tester";
/// In the person's group, not the person: what the group could do before a grant, it does after, and no more.
const GROUPMATE: &str = "groupmate";
const RECORD: &str = "/var/lib/nouride-run/folders";
const DROP_IN: &str = "/etc/systemd/system/nouride.service.d/60-folders.conf";
const RELOADS: &str = "/tmp/nr-folders-reloads";

struct World {
    root: PathBuf,
    socket: PathBuf,
    service_uid: u32,
    service_gid: u32,
}

fn sh(script: &str) {
    let status = Command::new("sh").arg("-c").arg(script).status().unwrap();
    assert!(status.success(), "setup failed: {script}");
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

fn id(flag: &str, name: &str) -> u32 {
    let out = Command::new("id").arg(flag).arg(name).output().unwrap();
    String::from_utf8_lossy(&out.stdout).trim().parse().unwrap()
}

/// The service user, the person and their groupmate, an install under `.nouride`, `/home/tester` 0750 with a project
/// in it, and the socket served as `Accept=yes` serves it. A `systemctl` that only says it was asked, since the
/// container has no systemd.
fn world() -> Option<&'static World> {
    static WORLD: OnceLock<Option<World>> = OnceLock::new();
    WORLD
        .get_or_init(|| {
            if unsafe { libc::geteuid() } != 0 {
                eprintln!("folder tests skipped: they need root (packages/isolation/scripts/test-root.sh)");
                return None;
            }
            let root = PathBuf::from(format!("/srv/nr-folders-{}", std::process::id()));
            sh(&format!(
                "set -e
                getent group nr-agents >/dev/null || groupadd --system nr-agents
                id {SERVICE} >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin {SERVICE}
                usermod -aG nr-agents {SERVICE}
                id {PERSON} >/dev/null 2>&1 || useradd --create-home --shell /bin/sh {PERSON}
                id {GROUPMATE} >/dev/null 2>&1 || useradd --no-create-home --shell /bin/sh -G {PERSON} {GROUPMATE}
                chmod 0750 /home/{PERSON}
                mkdir -p /etc/systemd/system
                R={root}/.nouride
                mkdir -p $R/workspace/shared $R/workspace/private $R/agents $R/jobs $R/credentials
                chown -R {SERVICE}:{SERVICE} {root}
                chmod 0755 {root}
                printf '#!/bin/sh\\necho \"$*\" >> {RELOADS}\\n' > /usr/sbin/systemctl; chmod 0755 /usr/sbin/systemctl",
                root = root.display(),
            ));
            let socket = root.join("run.sock");
            let listener = UnixListener::bind(&socket).unwrap();
            let service_uid = id("-u", SERVICE);
            let service_gid = id("-g", SERVICE);
            fs::set_permissions(&socket, fs::Permissions::from_mode(0o660)).unwrap();
            std::os::unix::fs::chown(&socket, Some(0), Some(service_gid)).unwrap();
            let at = |name: &str| root.join(".nouride").join(name).to_str().unwrap().to_string();
            let serve: Vec<String> = vec![
                "serve".into(),
                "--workspace".into(),
                at("workspace"),
                "--reads".into(),
                at("agents"),
                "--reads".into(),
                at("jobs"),
                "--credentials".into(),
                at("credentials"),
                "--service-user".into(),
                SERVICE.into(),
            ];
            thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let input = stream.try_clone().unwrap();
                    let mut served = Command::new("setpriv")
                        .args(["--bounding-set", HELPER_CAPS, "--", BIN])
                        .args(&serve)
                        .stdin(Stdio::from(std::os::fd::OwnedFd::from(input)))
                        .stdout(Stdio::from(std::os::fd::OwnedFd::from(stream)))
                        .stderr(Stdio::null())
                        .spawn()
                        .unwrap();
                    thread::spawn(move || served.wait());
                }
            });
            Some(World { root, socket, service_uid, service_gid })
        })
        .as_ref()
}

macro_rules! world_or_skip {
    () => {
        match world() {
            Some(world) => world,
            None => return,
        }
    };
}

impl World {
    /// The client as the daemon runs it: as the service user.
    fn client(&self, args: &[&str]) -> Output {
        Command::new(BIN)
            .arg(args[0])
            .args(["--socket", self.socket.to_str().unwrap()])
            .args(&args[1..])
            .env_clear()
            .env("PATH", "/usr/local/bin:/usr/bin:/bin")
            .current_dir("/")
            .uid(self.service_uid)
            .gid(self.service_gid)
            .output()
            .unwrap()
    }

    fn grant(&self, agent: &str, path: &str, read_only: bool) -> Output {
        let mut args = vec!["grant", "--agent", agent];
        if read_only {
            args.push("--read-only");
        }
        args.extend(["--", path]);
        self.client(&args)
    }

    fn revoke(&self, agent: &str, path: &str) -> Output {
        self.client(&["revoke", "--agent", agent, "--", path])
    }

    fn look(&self, agent: &str, path: &str) -> Output {
        self.client(&["look", "--agent", agent, "--", path])
    }

    /// A shell line as the agent, through the helper as every command of its runs.
    fn agent(&self, agent: &str, script: &str) -> Output {
        self.client(&["exec", "--agent", agent, "--cwd", "/", "--", "sh", "-c", script])
    }
}

/// A shell line as a person of the machine.
fn as_user(user: &str, script: &str) -> Output {
    Command::new("setpriv")
        .args([
            "--reuid",
            user,
            "--regid",
            user,
            "--init-groups",
            "--",
            "sh",
            "-c",
            script,
        ])
        .env_clear()
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .current_dir("/")
        .output()
        .unwrap()
}

fn said(out: &Output) -> String {
    format!("stdout: {} stderr: {}", text(&out.stdout), text(&out.stderr))
}

fn ok(out: &Output) -> bool {
    out.status.success()
}

/// A project of the person's: `a.txt` 0644, `run.sh` 0755, `sub/b.txt` 0640, the person's own.
fn project(name: &str) -> String {
    let dir = format!("/home/{PERSON}/{name}");
    sh(&format!(
        "set -e; rm -rf {dir}; mkdir -p {dir}/sub; echo a > {dir}/a.txt; chmod 0644 {dir}/a.txt
         printf '#!/bin/sh\\necho ran\\n' > {dir}/run.sh; chmod 0755 {dir}/run.sh
         echo b > {dir}/sub/b.txt; chmod 0640 {dir}/sub/b.txt; chmod 0750 {dir} {dir}/sub
         chown -R {PERSON}:{PERSON} {dir}"
    ));
    dir
}

/// Owner, group, and the owner's and others' bits of each file: what a grant must never change.
fn ownership(paths: &[String]) -> Vec<(u32, u32, u32)> {
    paths
        .iter()
        .map(|path| {
            let meta = fs::symlink_metadata(path).unwrap();
            (meta.uid(), meta.gid(), meta.mode() & 0o7707)
        })
        .collect()
}

fn mode(path: &str) -> u32 {
    fs::symlink_metadata(path).unwrap().mode() & 0o7777
}

#[test]
fn a_persons_folder_behind_a_0750_home_is_given_and_used_as_the_agent() {
    let world = world_or_skip!();
    let dir = project("projects");
    let files = vec![
        dir.clone(),
        format!("{dir}/a.txt"),
        format!("{dir}/run.sh"),
        format!("{dir}/sub/b.txt"),
    ];
    let before = ownership(&files);
    let modes: Vec<u32> = files.iter().map(|path| mode(path)).collect();
    // Before: the home keeps the agent out, so not even a read.
    assert!(!ok(&world.agent("fa", &format!("cat {dir}/a.txt"))));

    let out = world.grant("fa", &dir, false);
    assert!(ok(&out), "{}", said(&out));
    assert!(text(&out.stdout).starts_with("given changed="), "{}", said(&out));
    assert!(text(&out.stdout).contains(&format!("folder={dir}\n")));

    // It reads, writes, edits and runs there, as its own user.
    let used = world.agent(
        "fa",
        &format!("cat {dir}/a.txt && echo more >> {dir}/a.txt && echo made > {dir}/new.txt && mkdir {dir}/made && echo in > {dir}/made/c.txt && {dir}/run.sh && cat {dir}/sub/b.txt"),
    );
    assert!(ok(&used), "{}", said(&used));
    assert_eq!(text(&used.stdout), "a\nran\nb\n");
    // What it made stays the person's to edit, in a folder it made too.
    let edited = as_user(
        PERSON,
        &format!("echo theirs >> {dir}/new.txt && echo theirs >> {dir}/made/c.txt && cat {dir}/new.txt"),
    );
    assert!(ok(&edited), "{}", said(&edited));
    assert_eq!(text(&edited.stdout), "made\ntheirs\n");
    // Nothing of the person's changed hands or bits, and their group can do what it could: read a.txt, not write it.
    assert_eq!(ownership(&files), before);
    assert!(ok(&as_user(GROUPMATE, &format!("cat {dir}/a.txt"))));
    assert!(!ok(&as_user(GROUPMATE, &format!("echo x >> {dir}/a.txt"))));
    // The home above it is passed, not opened: a name in it is reached, the home is not listed.
    assert!(!ok(&world.agent("fa", &format!("ls /home/{PERSON}"))));
    // Nouride's own user reads there, as its file tools do, and writes nothing.
    assert!(ok(&as_user(
        SERVICE,
        &format!("cat {dir}/a.txt {dir}/new.txt && ls {dir}/sub")
    )));
    assert!(!ok(&as_user(SERVICE, &format!("echo x >> {dir}/a.txt"))));
    assert!(!ok(&as_user(SERVICE, &format!("touch {dir}/by-the-daemon"))));

    // Taken back: nothing of it reaches the agent, and every bit the files had before is what they have.
    let out = world.revoke("fa", &dir);
    assert!(ok(&out), "{}", said(&out));
    assert!(text(&out.stdout).starts_with("revoked changed="), "{}", said(&out));
    assert!(!ok(&world.agent("fa", &format!("cat {dir}/a.txt"))));
    assert!(!ok(&world.agent("fa", &format!("ls {dir}"))));
    assert!(!ok(&as_user(SERVICE, &format!("cat {dir}/a.txt"))));
    let after: Vec<u32> = files.iter().map(|path| mode(path)).collect();
    assert_eq!(after, modes, "the modes are as they were before the grant");
    assert!(!fs::read_to_string(RECORD).unwrap_or_default().contains("\tfa\t"));
}

#[test]
fn read_only_reads_and_never_writes() {
    let world = world_or_skip!();
    let dir = project("photos");
    let out = world.grant("fb", &dir, true);
    assert!(ok(&out), "{}", said(&out));
    assert!(ok(&world.agent("fb", &format!("cat {dir}/a.txt {dir}/sub/b.txt"))));
    assert!(!ok(&world.agent("fb", &format!("echo x >> {dir}/a.txt"))));
    assert!(!ok(&world.agent("fb", &format!("touch {dir}/new"))));
    // Read only runs nothing that was not already runnable, and runs what was.
    assert!(ok(&world.agent("fb", &format!("{dir}/run.sh"))));
    assert!(ok(&world.revoke("fb", &dir)));
}

#[test]
fn every_refusal_is_one_sentence_and_changes_nothing() {
    let world = world_or_skip!();
    let dir = project("refusals");
    let install = world.root.join(".nouride");
    fs::create_dir_all(format!("/home/{PERSON}/.ssh")).unwrap();
    fs::write(format!("{dir}/file.txt"), "x").unwrap();
    sh("mkdir -p /mnt/nr-noacl && (mountpoint -q /mnt/nr-noacl || mount -t ramfs ramfs /mnt/nr-noacl) && mkdir -p /mnt/nr-noacl/data");
    let other = install.join("workspace/private/someone");
    fs::create_dir_all(&other).unwrap();
    fs::create_dir_all(install.join("workspace/private/fc")).unwrap();
    fs::create_dir_all(install.join("data")).unwrap();
    let cases: Vec<(String, String)> = vec![
        ("/".into(), "/ is the whole machine: name the folder the agent needs.".into()),
        (format!("/home/{PERSON}"), format!("/home/{PERSON} is {PERSON}'s whole home: name the folder inside it the agent needs.")),
        ("/root".into(), "/root is root's whole home: name the folder inside it the agent needs.".into()),
        ("/etc".into(), "/etc is the system's own: no agent is given it.".into()),
        ("/home".into(), "/home holds everyone's folders: name the folder inside it the agent needs.".into()),
        (format!("/home/{PERSON}/.ssh"), format!("/home/{PERSON}/.ssh holds keys (.ssh): no agent is given a credential folder.")),
        (other.display().to_string(), format!("{} is Nouride's own: no agent is given it.", other.display())),
        (install.join("data").display().to_string(), format!("{} is Nouride's own: no agent is given it.", install.join("data").display())),
        (world.root.display().to_string(), format!("{} holds Nouride's own folder: name a folder inside it that does not.", world.root.display())),
        (install.join("workspace/private/fc").display().to_string(), format!("{} is already the agent's own.", install.join("workspace/private/fc").display())),
        (format!("{dir}/file.txt"), format!("{dir}/file.txt is a file: name the folder it is in.")),
        (format!("{dir}/missing"), format!("There is no folder at {dir}/missing.")),
        ("/mnt/nr-noacl/data".into(), "The filesystem at /mnt/nr-noacl/data keeps no ACLs, so the agent cannot be let in without changing who owns the files there.".into()),
    ];
    let record_before = fs::read_to_string(RECORD).unwrap_or_default();
    let home_before = mode(&format!("/home/{PERSON}"));
    for (path, sentence) in cases {
        let out = world.grant("fc", &path, false);
        assert_eq!(out.status.code(), Some(125), "{path}: {}", said(&out));
        assert_eq!(text(&out.stderr).trim(), format!("nouride-run: {sentence}"), "{path}");
    }
    assert_eq!(
        fs::read_to_string(RECORD).unwrap_or_default(),
        record_before,
        "nothing was recorded"
    );
    assert_eq!(
        mode(&format!("/home/{PERSON}")),
        home_before,
        "nothing above was touched"
    );
    assert!(!ok(&world.agent("fc", &format!("cat {dir}/file.txt"))));

    // One folder of the agent's never holds another: inside it, said; around a wider one, said with the way on.
    assert!(ok(&world.grant("fc", &format!("{dir}/sub"), false)));
    let inner = world.grant("fc", &format!("{dir}/sub/deeper-missing"), false);
    assert!(
        text(&inner.stderr).contains("There is no folder at"),
        "{}",
        said(&inner)
    );
    fs::create_dir_all(format!("{dir}/sub/deeper")).unwrap();
    let inner = world.grant("fc", &format!("{dir}/sub/deeper"), false);
    assert!(
        text(&inner.stderr).contains(&format!(
            "The agent already has {dir}/sub, which holds {dir}/sub/deeper."
        )),
        "{}",
        said(&inner)
    );
    let around = world.grant("fc", &dir, true);
    assert!(
        text(&around.stderr).contains(&format!(
            "The agent can write {dir}/sub, inside {dir}: take that one away first, or give {dir} read and write."
        )),
        "{}",
        said(&around)
    );
    // Read and write around it takes it in: one grant, the inner one replaced.
    let around = world.grant("fc", &dir, false);
    assert!(ok(&around), "{}", said(&around));
    assert!(
        text(&around.stdout).contains(&format!("replaced={dir}/sub\n")),
        "{}",
        said(&around)
    );
    let record = fs::read_to_string(RECORD).unwrap();
    assert!(!record.contains(&format!("\tfc\trw\t-\t{dir}/sub\n")), "{record}");
    assert!(ok(&world.revoke("fc", &dir)));
}

#[test]
fn a_link_is_resolved_before_anything_is_checked_and_never_followed_inside() {
    let world = world_or_skip!();
    let dir = project("links");
    sh(&format!(
        "set -e; ln -sfn /etc {dir}/to-etc; ln -sfn /home/{PERSON} {dir}/to-home; ln -sfn /etc/shadow {dir}/shadow-link
         echo root-only > /srv/nr-root-file; chmod 0600 /srv/nr-root-file; ln -f /srv/nr-root-file {dir}/hard
         mkdir -p {dir}/.ssh; echo key > {dir}/.ssh/id; chown -R {PERSON}:{PERSON} {dir}/.ssh; chmod 0700 {dir}/.ssh"
    ));
    let to_etc = world.grant("fd", &format!("{dir}/to-etc"), false);
    assert_eq!(
        text(&to_etc.stderr).trim(),
        "nouride-run: /etc is the system's own: no agent is given it."
    );
    let to_home = world.grant("fd", &format!("{dir}/to-home"), false);
    assert!(
        text(&to_home.stderr).contains(&format!("/home/{PERSON} is {PERSON}'s whole home")),
        "{}",
        said(&to_home)
    );

    let out = world.grant("fd", &dir, false);
    assert!(ok(&out), "{}", said(&out));
    // The link was not followed: /etc/shadow is as closed as ever. The hard link to root's file, and the keys inside, are left.
    assert!(!ok(&world.agent("fd", &format!("cat {dir}/shadow-link"))));
    assert!(!ok(&world.agent("fd", "cat /etc/shadow")));
    assert!(!ok(&world.agent("fd", &format!("cat {dir}/hard"))));
    assert!(!ok(&world.agent("fd", "cat /srv/nr-root-file")));
    assert!(!ok(&world.agent("fd", &format!("cat {dir}/.ssh/id"))));
    let left: u64 = text(&out.stdout)
        .split_whitespace()
        .find_map(|word| word.strip_prefix("left="))
        .unwrap()
        .parse()
        .unwrap();
    assert!(
        left >= 2,
        "the hard link and the key folder are counted: {}",
        said(&out)
    );
    assert!(ok(&world.revoke("fd", &dir)));
}

#[test]
fn taking_one_back_leaves_what_another_grant_of_the_agent_needs() {
    let world = world_or_skip!();
    let first = project("first");
    let second = project("second");
    sh(&format!("echo hello > /home/{PERSON}/public.txt; chmod 0644 /home/{PERSON}/public.txt; chown {PERSON}: /home/{PERSON}/public.txt"));
    let home_mode = mode(&format!("/home/{PERSON}"));
    assert!(ok(&world.grant("fe", &first, false)));
    assert!(ok(&world.grant("fe", &second, true)));
    assert!(
        ok(&world.agent("fe", &format!("cat /home/{PERSON}/public.txt"))),
        "the home is passed"
    );
    assert!(ok(&world.revoke("fe", &first)));
    assert!(!ok(&world.agent("fe", &format!("cat {first}/a.txt"))));
    assert!(
        ok(&world.agent("fe", &format!("cat {second}/a.txt"))),
        "the second still reaches through the home"
    );
    assert!(ok(&world.revoke("fe", &second)));
    assert!(
        !ok(&world.agent("fe", &format!("cat /home/{PERSON}/public.txt"))),
        "the home's entry went with the last grant"
    );
    assert_eq!(mode(&format!("/home/{PERSON}")), home_mode);
    // Taking back what was never given says so.
    let absent = world.revoke("fe", &second);
    assert_eq!(text(&absent.stdout), "absent\n", "{}", said(&absent));
}

#[test]
fn two_agents_in_one_folder_each_keep_their_own_until_their_own_goes() {
    let world = world_or_skip!();
    let dir = project("shared-two");
    assert!(ok(&world.grant("fi", &dir, false)));
    assert!(ok(&world.grant("fj", &dir, true)));
    assert!(ok(&world.revoke("fi", &dir)));
    assert!(!ok(&world.agent("fi", &format!("cat {dir}/a.txt"))));
    assert!(
        ok(&world.agent("fj", &format!("cat {dir}/a.txt"))),
        "the other agent's grant is its own"
    );
    assert!(!ok(&world.agent("fj", &format!("touch {dir}/x"))));
    assert!(
        ok(&as_user(SERVICE, &format!("cat {dir}/a.txt"))),
        "Nouride's own user still reads for the other"
    );
    assert!(ok(&world.revoke("fj", &dir)));
    assert!(!ok(&as_user(SERVICE, &format!("cat {dir}/a.txt"))));
}

#[test]
fn a_deleted_agent_has_every_grant_taken_back_and_its_files_handed_to_the_owner() {
    let world = world_or_skip!();
    let dir = project("handed");
    assert!(ok(&world.grant("ff", &dir, false)));
    let number = id("-u", "nr-ff");
    assert!(ok(&world.agent("ff", &format!("echo mine > {dir}/made-by-agent.txt"))));
    assert_eq!(
        fs::metadata(format!("{dir}/made-by-agent.txt")).unwrap().uid(),
        id("-u", "nr-ff")
    );
    let out = world.client(&["remove", "--agent", "ff"]);
    assert!(ok(&out), "{}", said(&out));
    assert!(text(&out.stdout).starts_with("removed"), "{}", said(&out));
    let made = fs::metadata(format!("{dir}/made-by-agent.txt")).unwrap();
    assert_eq!(made.uid(), id("-u", PERSON), "the file it made is the person's now");
    assert!(!fs::read_to_string(RECORD).unwrap_or_default().contains("\tff\t"));
    // A user made later under the same number reaches nothing there: no entry names it.
    sh(&format!(
        "useradd --uid {number} --no-create-home --shell /bin/sh nr-reused"
    ));
    assert!(!ok(&as_user("nr-reused", &format!("ls {dir}"))));
    assert!(!ok(&as_user("nr-reused", &format!("cat {dir}/a.txt"))));
    sh("userdel nr-reused");
}

#[test]
fn a_folder_the_daemon_sees_read_only_is_opened_by_a_drop_in_and_closed_with_the_last() {
    let world = world_or_skip!();
    sh("set -e; mkdir -p /srv/nr-data /srv/nr-photos; echo d > /srv/nr-data/d.txt; rm -f /tmp/nr-folders-reloads");
    // The daemon's view: a mount namespace where both are read-only, as `ProtectSystem=strict` leaves them.
    let in_daemon_view = |args: &str| {
        let script = format!(
            "mount --bind /srv/nr-data /srv/nr-data && mount -o remount,ro,bind /srv/nr-data \
             && mount --bind /srv/nr-photos /srv/nr-photos && mount -o remount,ro,bind /srv/nr-photos \
             && exec setpriv --reuid={uid} --regid={gid} --clear-groups {BIN} {args}",
            uid = world.service_uid,
            gid = world.service_gid,
        );
        Command::new("unshare")
            .args(["--mount", "--propagation", "private", "sh", "-c", &script])
            .output()
            .unwrap()
    };
    let socket = world.socket.display();
    let out = in_daemon_view(&format!("grant --socket {socket} --agent fg -- /srv/nr-data"));
    assert!(ok(&out), "{}", said(&out));
    assert!(text(&out.stdout).starts_with("opens changed="), "{}", said(&out));
    assert_eq!(
        fs::read_to_string(DROP_IN)
            .unwrap()
            .lines()
            .filter(|line| line.starts_with("ReadWritePaths="))
            .collect::<Vec<_>>(),
        vec!["ReadWritePaths=-/srv/nr-data"]
    );
    assert_eq!(fs::read_to_string(RELOADS).unwrap(), "daemon-reload\n");
    // The rights are given at once, in the machine's own view: only the daemon's view waits for its restart.
    assert!(ok(&world.agent("fg", "echo w > /srv/nr-data/w.txt")));
    // Read only needs no opening: reading works where the daemon's view is read-only.
    let photos = in_daemon_view(&format!(
        "grant --socket {socket} --agent fg --read-only -- /srv/nr-photos"
    ));
    assert!(text(&photos.stdout).starts_with("given changed="), "{}", said(&photos));
    assert!(!fs::read_to_string(DROP_IN).unwrap().contains("nr-photos"));
    // Taken back, the drop-in goes with the last folder it opened, and systemd is told.
    assert!(ok(&world.revoke("fg", "/srv/nr-data")));
    assert!(!Path::new(DROP_IN).exists());
    assert_eq!(fs::read_to_string(RELOADS).unwrap(), "daemon-reload\ndaemon-reload\n");
    assert!(ok(&world.revoke("fg", "/srv/nr-photos")));
}

#[test]
fn look_names_the_repository_or_the_folder_and_never_above_a_home() {
    let world = world_or_skip!();
    let dir = project("work");
    sh(&format!(
        "set -e; mkdir -p {dir}/app/.git {dir}/app/src {dir}/plain; chown -R {PERSON}: {dir}"
    ));
    let folder = |out: &Output| text(&out.stdout);
    assert_eq!(
        folder(&world.look("fh", &format!("{dir}/app/src/not-yet.ts"))),
        format!("folder={dir}/app\nhas=-\n")
    );
    assert_eq!(
        folder(&world.look("fh", &format!("{dir}/plain/notes.md"))),
        format!("folder={dir}/plain\nhas=-\n")
    );
    let home = world.look("fh", &format!("/home/{PERSON}/todo.md"));
    assert!(
        text(&home.stderr).contains(&format!("/home/{PERSON} is {PERSON}'s whole home")),
        "{}",
        said(&home)
    );
    // A path inside a folder it has is asked for as that folder, with what it has.
    assert!(ok(&world.grant("fh", &dir, true)));
    assert_eq!(
        folder(&world.look("fh", &format!("{dir}/plain/x"))),
        format!("folder={dir}\nhas=r\n")
    );
    // Looking changed nothing: the agent still only reads.
    assert!(!ok(&world.agent("fh", &format!("touch {dir}/plain/x"))));
    assert!(ok(&world.revoke("fh", &dir)));
}
