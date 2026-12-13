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

    /// A revoke saying where the folder is now (`--now-at <path>`) or that it is gone (`--gone`).
    fn revoke_now(&self, agent: &str, path: &str, now: &[&str]) -> Output {
        let mut args = vec!["revoke", "--agent", agent];
        args.extend(now);
        args.extend(["--", path]);
        self.client(&args)
    }

    fn list(&self, agent: &str) -> String {
        text(&self.client(&["list", "--agent", agent]).stdout)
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

/// The users one of a folder's ACLs names (`access` or `default`), read raw: none where it has no such ACL. For
/// what doing cannot show: an entry left on a folder nobody can reach any more.
fn named_users(path: &str, which: &str) -> Vec<u32> {
    let name = std::ffi::CString::new(format!("system.posix_acl_{which}")).unwrap();
    let c_path = std::ffi::CString::new(path).unwrap();
    let mut buf = vec![0u8; 4096];
    let n = unsafe { libc::getxattr(c_path.as_ptr(), name.as_ptr(), buf.as_mut_ptr().cast(), buf.len()) };
    if n < 4 {
        return vec![];
    }
    let (entries, _) = buf[4..n as usize].as_chunks::<8>();
    entries
        .iter()
        .filter(|entry| u16::from_le_bytes([entry[0], entry[1]]) == 0x02)
        .map(|entry| u32::from_le_bytes([entry[4], entry[5], entry[6], entry[7]]))
        .collect()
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
    sh(&format!("mkdir -p /mnt/nr-noacl && (mountpoint -q /mnt/nr-noacl || mount -t ramfs ramfs /mnt/nr-noacl) && mkdir -p /mnt/nr-noacl/data && chown {PERSON}: /mnt/nr-noacl/data"));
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
    sh(&format!("chown {PERSON}: {dir}/sub/deeper"));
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
    let before = (named_users(&dir, "access"), named_users(&dir, "default"));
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
    // What the first grant put there was not "there before" for the second: the last one gone, nothing is left.
    assert_eq!(
        (named_users(&dir, "access"), named_users(&dir, "default")),
        before,
        "the folder's entries are as they were"
    );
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
    sh(&format!("set -e; mkdir -p /srv/nr-data /srv/nr-photos; echo d > /srv/nr-data/d.txt; chown -R {PERSON}: /srv/nr-data /srv/nr-photos; rm -f /tmp/nr-folders-reloads"));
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

#[test]
fn only_a_persons_folder_is_given_even_asked_straight_from_the_socket() {
    let world = world_or_skip!();
    // Root's, a system account's, and a person's folder inside root's closed one: each refused, nothing changed.
    sh(&format!(
        "set -e; mkdir -p /srv/nr-root-data /srv/nr-vault/proj /srv/nr-sys; echo r > /srv/nr-root-data/r.txt
         chmod 0700 /srv/nr-vault; chown {PERSON}: /srv/nr-vault/proj
         id nrsysacct >/dev/null 2>&1 || useradd --system --no-create-home nrsysacct; chown nrsysacct: /srv/nr-sys"
    ));
    let root = world.grant("fk", "/srv/nr-root-data", false);
    assert_eq!(
        text(&root.stderr).trim(),
        "nouride-run: /srv/nr-root-data is root's: no agent is given a folder of root's. Name a folder a person owns."
    );
    let sys = world.grant("fk", "/srv/nr-sys", true);
    assert!(
        text(&sys.stderr).contains("/srv/nr-sys is nrsysacct's, an account of the system's: no agent is given it."),
        "{}",
        said(&sys)
    );
    let vault = world.grant("fk", "/srv/nr-vault/proj", false);
    assert_eq!(
        text(&vault.stderr).trim(),
        "nouride-run: /srv/nr-vault keeps others out and is not the folder's owner's, so the agent cannot be let through it."
    );
    assert!(
        !ok(&world.agent("fk", "cat /srv/nr-root-data/r.txt; touch /srv/nr-root-data/x"))
            || !Path::new("/srv/nr-root-data/x").exists()
    );
    assert!(
        !fs::read_to_string(RECORD).unwrap_or_default().contains("\tfk\t"),
        "nothing was recorded"
    );
    // Another agent's own folder, and Nouride's own user's.
    let theirs = world.root.join(".nouride/workspace/private/fa");
    fs::create_dir_all(&theirs).unwrap();
    let out = world.grant("fk", theirs.to_str().unwrap(), true);
    assert!(text(&out.stderr).contains("is Nouride's own"), "{}", said(&out));
}

#[test]
fn taken_back_what_the_agent_made_is_the_persons_and_shut_to_others_writing() {
    let world = world_or_skip!();
    let dir = project("handed-back");
    assert!(ok(&world.grant("fl", &dir, false)));
    assert!(ok(&world.agent(
        "fl",
        &format!("mkdir {dir}/made && echo x > {dir}/made/build.sh && chmod 0777 {dir}/made {dir}/made/build.sh")
    )));
    assert!(ok(&world.revoke("fl", &dir)));
    for made in [format!("{dir}/made"), format!("{dir}/made/build.sh")] {
        let meta = fs::metadata(&made).unwrap();
        assert_eq!(meta.uid(), id("-u", PERSON), "{made} is the person's");
        assert_eq!(
            meta.mode() & 0o6002,
            0,
            "{made} is shut to others' writing, and runs as nobody else"
        );
    }
    // The person's group: with an ACL the mode's group bits are its mask, so it is tried, not read.
    assert!(!ok(&as_user(GROUPMATE, &format!("echo g >> {dir}/made/build.sh"))));
    assert!(!ok(&as_user(GROUPMATE, &format!("touch {dir}/made/new"))));
    assert!(!ok(&world.agent("fl", &format!("echo again >> {dir}/made/build.sh"))));
    // Read and write made read only: the same, before reading is given.
    assert!(ok(&world.grant("fl", &dir, false)));
    assert!(ok(&world.agent("fl", &format!("echo y > {dir}/mine.txt"))));
    assert!(ok(&world.grant("fl", &dir, true)));
    assert_eq!(fs::metadata(format!("{dir}/mine.txt")).unwrap().uid(), id("-u", PERSON));
    assert!(!ok(&world.agent("fl", &format!("echo z >> {dir}/mine.txt"))));
    assert!(ok(&world.agent("fl", &format!("cat {dir}/mine.txt"))));
    assert!(ok(&world.revoke("fl", &dir)));
}

#[test]
fn two_agents_writing_one_folder_keep_writing_what_the_other_made_after_it_goes() {
    let world = world_or_skip!();
    let dir = project("two-writing");
    assert!(ok(&world.grant("fr", &dir, false)));
    assert!(ok(&world.grant("fs", &dir, false)));
    assert!(ok(&world.agent("fr", &format!("echo a > {dir}/by-fr.txt"))));
    assert!(ok(&world.revoke("fr", &dir)));
    assert_eq!(
        fs::metadata(format!("{dir}/by-fr.txt")).unwrap().uid(),
        id("-u", PERSON)
    );
    assert!(
        ok(&world.agent("fs", &format!("echo b >> {dir}/by-fr.txt"))),
        "the agent still given the folder writes what the other made"
    );
    assert!(
        !ok(&as_user(GROUPMATE, &format!("echo c >> {dir}/by-fr.txt"))),
        "the person's group does not"
    );
    assert!(ok(&world.revoke("fs", &dir)));
}

#[test]
fn a_deleted_agent_whose_files_cannot_all_be_handed_over_keeps_its_user_however_often_it_is_asked() {
    let world = world_or_skip!();
    let dir = project("too-deep");
    assert!(ok(&world.grant("fq", &dir, false)));
    // Deeper than any hand-over goes.
    assert!(ok(&world.agent(
        "fq",
        &format!("p={dir}/deep; i=0; while [ $i -lt 520 ]; do p=$p/d; i=$((i+1)); done; mkdir -p $p")
    )));
    for attempt in 1..=2 {
        let out = world.client(&["remove", "--agent", "fq"]);
        assert!(!ok(&out), "attempt {attempt}: {}", said(&out));
        assert!(
            said(&out).contains("could not be handed over, so the user is left"),
            "attempt {attempt}: {}",
            said(&out)
        );
        assert!(
            Command::new("id").arg("nr-fq").output().unwrap().status.success(),
            "attempt {attempt}: the user is kept"
        );
        assert!(
            fs::read_to_string(RECORD).unwrap_or_default().contains("\tfq\trw\t"),
            "attempt {attempt}: its grant is kept"
        );
    }
    // What is left taken away by the person, the delete goes through.
    sh(&format!("rm -rf {dir}/deep"));
    let out = world.client(&["remove", "--agent", "fq"]);
    assert!(ok(&out), "{}", said(&out));
}

#[test]
fn a_deleted_agents_running_command_is_ended_before_its_folders_are_taken_back() {
    let world = world_or_skip!();
    let dir = project("busy");
    assert!(ok(&world.grant("fm", &dir, false)));
    // A command of its, still making files while it is deleted.
    let mut busy = Command::new(BIN)
        .args([
            "exec",
            "--socket",
            world.socket.to_str().unwrap(),
            "--agent",
            "fm",
            "--cwd",
            "/",
            "--",
        ])
        .args([
            "sh",
            "-c",
            &format!("while true; do touch {dir}/spin.$(date +%s%N); sleep 0.05; done"),
        ])
        .uid(world.service_uid)
        .gid(world.service_gid)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(600));
    let number = id("-u", "nr-fm");
    let out = world.client(&["remove", "--agent", "fm"]);
    let _ = busy.kill();
    let _ = busy.wait();
    assert!(ok(&out), "{}", said(&out));
    let left = Command::new("find")
        .args([&dir, "-uid", &number.to_string()])
        .output()
        .unwrap();
    assert_eq!(text(&left.stdout), "", "nothing of its number is left in the folder");
}

#[test]
fn a_grant_cut_off_part_way_is_recorded_and_taken_back_whole() {
    let world = world_or_skip!();
    let dir = project("big");
    sh(&format!("set -e; for i in $(seq 1 40); do mkdir -p {dir}/d$i; for j in $(seq 1 400); do : > {dir}/d$i/f$j; done; done; chown -R {PERSON}: {dir}"));
    let mut granting = Command::new(BIN)
        .args([
            "grant",
            "--socket",
            world.socket.to_str().unwrap(),
            "--agent",
            "fn",
            "--",
            &dir,
        ])
        .uid(world.service_uid)
        .gid(world.service_gid)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    // The helper, killed once the record is written and before the walk is done.
    for _ in 0..200 {
        if fs::read_to_string(RECORD).unwrap_or_default().contains("\tfn\trw\t") {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    sh("for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null | grep -q '[n]ouride-run serve' && kill -9 ${p#/proc/}; done; true");
    let _ = granting.wait();
    assert!(
        fs::read_to_string(RECORD).unwrap().contains("given\tfn\trw\t-\t"),
        "the grant was recorded before the walk"
    );
    assert!(ok(&world.revoke("fn", &dir)));
    let reach = world.agent("fn", &format!("cat {dir}/d1/f1 {dir}/d40/f400; touch {dir}/x"));
    assert!(!ok(&reach), "nothing of the cut-off grant is left");
}

#[test]
fn a_path_that_is_not_plain_text_is_refused() {
    let world = world_or_skip!();
    use std::os::unix::ffi::OsStrExt;
    let raw = std::ffi::OsStr::from_bytes(b"/home/tester/caf\xe9");
    let out = Command::new(BIN)
        .args([
            "grant",
            "--socket",
            world.socket.to_str().unwrap(),
            "--agent",
            "fo",
            "--",
        ])
        .arg(raw)
        .uid(world.service_uid)
        .gid(world.service_gid)
        .output()
        .unwrap();
    assert!(
        text(&out.stderr).contains("is not a folder's full path in plain text"),
        "{}",
        said(&out)
    );
}

#[test]
fn a_renamed_folder_of_keys_is_still_left_out_and_a_hard_link_is_only_read() {
    let world = world_or_skip!();
    let dir = project("keys-and-links");
    sh(&format!(
        "set -e; mkdir -p {dir}/.aws; echo secret > {dir}/.aws/credentials; chmod 0700 {dir}/.aws
         echo shared > /home/{PERSON}/linked.txt; ln -f /home/{PERSON}/linked.txt {dir}/linked.txt; chown -R {PERSON}: {dir} /home/{PERSON}/linked.txt"
    ));
    assert!(ok(&world.grant("fp", &dir, false)));
    assert!(!ok(&world.agent("fp", &format!("cat {dir}/.aws/credentials"))));
    // Renamed by the agent, which may rename in a folder it writes: the next walk still leaves it out.
    assert!(ok(&world.agent("fp", &format!("mv {dir}/.aws {dir}/aws-old"))));
    assert!(ok(&world.grant("fp", &dir, false)));
    assert!(!ok(&world.agent("fp", &format!("cat {dir}/aws-old/credentials"))));
    // A file with another name elsewhere is read, never written.
    assert!(ok(&world.agent("fp", &format!("cat {dir}/linked.txt"))));
    assert!(!ok(&world.agent("fp", &format!("echo x >> {dir}/linked.txt"))));
    // The helper lists what it gave.
    let listed = world.client(&["list", "--agent", "fp"]);
    assert_eq!(text(&listed.stdout), format!("given\trw\t{dir}\n"));
    assert!(ok(&world.revoke("fp", &dir)));
    // Taken back and given again, or given to another agent: still left out.
    assert!(ok(&world.grant("fp", &dir, false)));
    assert!(!ok(&world.agent("fp", &format!("cat {dir}/aws-old/credentials"))));
    assert!(ok(&world.grant("ft", &dir, false)));
    assert!(!ok(&world.agent("ft", &format!("cat {dir}/aws-old/credentials"))));
    assert!(ok(&world.revoke("fp", &dir)));
    assert!(ok(&world.revoke("ft", &dir)));
}

/// An entry for `uid` with `perm`, set on `path` by hand as a person would with `setfacl -m u:<uid>:<perm>`.
fn set_user_entry(path: &str, uid: u32, perm: u16) {
    let mode = mode(path);
    let bits = |shift: u32| ((mode >> shift) & 7) as u16;
    let mut bytes = 2u32.to_le_bytes().to_vec();
    for (tag, perm, id) in [
        (0x01u16, bits(6), u32::MAX),
        (0x02, perm, uid),
        (0x04, bits(3), u32::MAX),
        (0x10, bits(3) | perm, u32::MAX),
        (0x20, bits(0), u32::MAX),
    ] {
        bytes.extend(tag.to_le_bytes());
        bytes.extend(perm.to_le_bytes());
        bytes.extend(id.to_le_bytes());
    }
    let name = std::ffi::CString::new("system.posix_acl_access").unwrap();
    let c_path = std::ffi::CString::new(path).unwrap();
    let done = unsafe { libc::setxattr(c_path.as_ptr(), name.as_ptr(), bytes.as_ptr().cast(), bytes.len(), 0) };
    assert_eq!(done, 0, "{}", std::io::Error::last_os_error());
}

#[test]
fn an_entry_nourides_user_had_on_the_folder_stays_there_alone_when_the_grant_goes() {
    let world = world_or_skip!();
    let dir = project("had-service");
    let secret = format!("{dir}/sub/secret.txt");
    sh(&format!(
        "echo s > {secret}; chmod 0600 {secret}; chown {PERSON}: {secret}"
    ));
    set_user_entry(&dir, world.service_uid, 5);
    assert!(ok(&world.grant("fu", &dir, false)));
    assert!(
        named_users(&secret, "access").contains(&world.service_uid),
        "the grant lets the daemon's file tools read"
    );
    assert!(ok(&world.revoke("fu", &dir)));
    assert!(
        named_users(&dir, "access").contains(&world.service_uid),
        "the folder's own entry stays"
    );
    assert!(
        !named_users(&secret, "access").contains(&world.service_uid),
        "below it, what the grant put there goes with it"
    );
    assert!(!named_users(&format!("{dir}/sub"), "access").contains(&world.service_uid));
    // It had none in the folder's default ACL: what the person makes there later is not the daemon's to read.
    assert!(!named_users(&dir, "default").contains(&world.service_uid));
}

#[test]
fn a_home_reached_through_a_link_is_still_a_home_and_what_runs_as_its_person_is_still_refused() {
    let world = world_or_skip!();
    // The user database names the link; the folder asked for resolves past it.
    sh(
        "set -e; mkdir -p /srv/nr-real-homes/linkedp/.config /srv/nr-real-homes/linkedp/work
        ln -sfn /srv/nr-real-homes/linkedp /home/linkedp
        id linkedp >/dev/null 2>&1 || useradd --uid 1500 --no-create-home --home-dir /home/linkedp --shell /bin/sh linkedp
        chown -R linkedp: /srv/nr-real-homes/linkedp; chmod 0750 /srv/nr-real-homes/linkedp",
    );
    let config = world.grant("fv", "/home/linkedp/.config", false);
    assert!(!ok(&config));
    assert!(
        said(&config).contains("holds what runs as linkedp (.config)"),
        "{}",
        said(&config)
    );
    let home = world.grant("fv", "/home/linkedp", false);
    assert!(!ok(&home));
    assert!(said(&home).contains("is linkedp's whole home"), "{}", said(&home));
    assert!(ok(&world.grant("fv", "/home/linkedp/work", false)));
    assert!(ok(&world.revoke("fv", "/home/linkedp/work")));
}

#[test]
fn a_new_file_under_a_default_acl_is_no_more_open_than_the_systems_umask() {
    let world = world_or_skip!();
    let dir = project("umask");
    sh("cp /etc/login.defs /tmp/nr-login.defs.orig 2>/dev/null; touch /etc/login.defs; sed -i '/^UMASK/d' /etc/login.defs; echo 'UMASK 077' >> /etc/login.defs");
    let out = world.grant("fum", &dir, false);
    sh("if [ -f /tmp/nr-login.defs.orig ]; then cp /tmp/nr-login.defs.orig /etc/login.defs; else rm -f /etc/login.defs; fi");
    assert!(ok(&out), "{}", said(&out));
    assert!(ok(&as_user(PERSON, &format!("echo private > {dir}/new.env"))));
    assert!(
        !ok(&as_user(GROUPMATE, &format!("cat {dir}/new.env"))),
        "the group reads no more than the umask lets it"
    );
    assert!(ok(&world.revoke("fum", &dir)));
}

/// A folder's ACL written raw, as `setfacl` would write it: `(tag, perm, id)` entries, the kernel's tags (1 the owner,
/// 2 a user, 4 the owning group, 8 a group, 0x10 the mask, 0x20 others).
fn set_acl(path: &str, which: &str, entries: &[(u16, u16, u32)]) {
    let mut bytes = 2u32.to_le_bytes().to_vec();
    let mut sorted = entries.to_vec();
    sorted.sort_by_key(|(tag, _, id)| (*tag, *id));
    for (tag, perm, id) in sorted {
        bytes.extend(tag.to_le_bytes());
        bytes.extend(perm.to_le_bytes());
        bytes.extend(id.to_le_bytes());
    }
    let name = std::ffi::CString::new(format!("system.posix_acl_{which}")).unwrap();
    let c_path = std::ffi::CString::new(path).unwrap();
    let done = unsafe { libc::setxattr(c_path.as_ptr(), name.as_ptr(), bytes.as_ptr().cast(), bytes.len(), 0) };
    assert_eq!(done, 0, "{path}: {}", std::io::Error::last_os_error());
}

/// The groups one of a path's ACLs names.
fn named_groups(path: &str, which: &str) -> Vec<u32> {
    let name = std::ffi::CString::new(format!("system.posix_acl_{which}")).unwrap();
    let c_path = std::ffi::CString::new(path).unwrap();
    let mut buf = vec![0u8; 4096];
    let n = unsafe { libc::getxattr(c_path.as_ptr(), name.as_ptr(), buf.as_mut_ptr().cast(), buf.len()) };
    if n < 4 {
        return vec![];
    }
    let (entries, _) = buf[4..n as usize].as_chunks::<8>();
    entries
        .iter()
        .filter(|entry| u16::from_le_bytes([entry[0], entry[1]]) == 0x08)
        .map(|entry| u32::from_le_bytes([entry[4], entry[5], entry[6], entry[7]]))
        .collect()
}

#[test]
fn what_the_agent_made_keeps_no_entry_it_set_itself_once_handed_over() {
    let world = world_or_skip!();
    let base = format!("/srv/nr-m4-{}", std::process::id());
    let groupmate = id("-u", GROUPMATE);
    // Two folders of the person's that others pass, as /srv/data is: one with no default ACL, one with the person's own.
    sh(&format!(
        "set -e; rm -rf {base}; mkdir -p {base}/plain {base}/theirs; chown {PERSON}: {base}/plain {base}/theirs
         chmod 0755 {base} {base}/plain {base}/theirs"
    ));
    set_acl(
        &format!("{base}/theirs"),
        "default",
        &[
            (0x01, 7, u32::MAX),
            (0x02, 5, groupmate),
            (0x04, 5, u32::MAX),
            (0x10, 5, u32::MAX),
            (0x20, 5, u32::MAX),
        ],
    );
    // Another agent, in nr-agents as every agent is.
    assert!(ok(&world.agent("fx", "true")));
    let nr_agents: u32 = text(
        &Command::new("getent")
            .args(["group", "nr-agents"])
            .output()
            .unwrap()
            .stdout,
    )
    .split(':')
    .nth(2)
    .unwrap()
    .trim()
    .parse()
    .unwrap();
    for name in ["plain", "theirs"] {
        let dir = format!("{base}/{name}");
        assert!(ok(&world.grant("fw", &dir, false)));
        assert!(ok(
            &world.agent("fw", &format!("mkdir {dir}/made && echo x > {dir}/made/file.txt"))
        ));
        // What the agent may do to what it owns: every agent let in, and others let write, in its default too.
        let open = [
            (0x01, 7, u32::MAX),
            (0x04, 5, u32::MAX),
            (0x08, 7, nr_agents),
            (0x10, 7, u32::MAX),
            (0x20, 7, u32::MAX),
        ];
        set_acl(&format!("{dir}/made"), "access", &open);
        set_acl(&format!("{dir}/made"), "default", &open);
        set_acl(&format!("{dir}/made/file.txt"), "access", &open);
        assert!(
            ok(&world.agent("fx", &format!("echo y >> {dir}/made/file.txt"))),
            "{name}: before, another agent writes there through the agent's own entry"
        );
        assert!(ok(&world.revoke("fw", &dir)));
        assert!(
            !ok(&world.agent("fx", &format!("echo z >> {dir}/made/file.txt"))),
            "{name}: another agent no longer writes what it made"
        );
        assert!(!ok(&world.agent("fx", &format!("touch {dir}/made/new-by-fx"))));
        for made in [format!("{dir}/made"), format!("{dir}/made/file.txt")] {
            assert!(
                !named_groups(&made, "access").contains(&nr_agents),
                "{made}: the agent's group entry is gone"
            );
            assert!(
                !named_groups(&made, "default").contains(&nr_agents),
                "{made}: and from its default"
            );
            assert_eq!(mode(&made) & 0o002, 0, "{made}: others do not write");
        }
        // What the person makes there now has nothing of the agent's making.
        assert!(ok(&as_user(
            PERSON,
            &format!("umask 022; echo p > {dir}/made/by-person.txt")
        )));
        let new = format!("{dir}/made/by-person.txt");
        assert!(!named_groups(&new, "access").contains(&nr_agents), "{new}");
        assert_eq!(
            mode(&new) & 0o007,
            0o004,
            "{new}: others read at most, as the folder's own default says"
        );
        // The person's own default ACL is what the folder the agent made has now, as if they had made it.
        if name == "theirs" {
            assert!(named_users(&format!("{dir}/made"), "default").contains(&groupmate));
            assert!(named_users(&new, "access").contains(&groupmate));
        }
    }
}

#[test]
fn a_default_acl_the_person_set_that_names_nobody_is_still_there_after_the_grant_goes() {
    let world = world_or_skip!();
    let dir = project("own-default");
    let others_read = [(0x01, 7, u32::MAX), (0x04, 5, u32::MAX), (0x20, 4, u32::MAX)];
    set_acl(&dir, "default", &others_read);
    assert!(ok(&world.grant("fy", &dir, false)));
    assert!(ok(&world.revoke("fy", &dir)));
    assert!(ok(&as_user(PERSON, &format!("umask 077; echo p > {dir}/after.txt"))));
    assert_eq!(
        mode(&format!("{dir}/after.txt")) & 0o007,
        0o004,
        "a file the person makes there is as their own default ACL says, not their umask"
    );
}

#[test]
fn a_take_back_that_leaves_what_the_agent_made_keeps_the_grant_and_its_user_on_revoke_too() {
    let world = world_or_skip!();
    let dir = project("stuck-revoke");
    assert!(ok(&world.grant("fz", &dir, false)));
    assert!(ok(&world.agent(
        "fz",
        &format!("p={dir}/deep; i=0; while [ $i -lt 520 ]; do p=$p/d; i=$((i+1)); done; mkdir -p $p")
    )));
    // Deleted with its files stuck: the user is kept, and so is the grant.
    assert!(!ok(&world.client(&["remove", "--agent", "fz"])));
    // An agent made again under the id has the same user, and its card's Remove asks the helper to take it back.
    for attempt in 1..=2 {
        let out = world.revoke("fz", &dir);
        assert!(ok(&out), "attempt {attempt}: {}", said(&out));
        let stuck: u64 = text(&out.stdout)
            .split_whitespace()
            .find_map(|word| word.strip_prefix("stuck="))
            .and_then(|n| n.parse().ok())
            .unwrap_or(0);
        assert!(stuck > 0, "attempt {attempt}: says what is stuck: {}", said(&out));
        let listed = text(&world.client(&["list", "--agent", "fz"]).stdout);
        assert_eq!(
            listed,
            format!("given\trw\t{dir}\tstuck={stuck}\n"),
            "attempt {attempt}: the grant is kept"
        );
    }
    let out = world.client(&["remove", "--agent", "fz"]);
    assert!(!ok(&out), "{}", said(&out));
    assert!(
        Command::new("id").arg("nr-fz").output().unwrap().status.success(),
        "the user is kept while its files are in the person's folder"
    );
    // Taken away by the person, the next Remove takes the grant back whole, and the delete goes through.
    sh(&format!("rm -rf {dir}/deep"));
    let out = world.revoke("fz", &dir);
    assert!(text(&out.stdout).contains("stuck=0"), "{}", said(&out));
    assert_eq!(text(&world.client(&["list", "--agent", "fz"]).stdout), "");
    assert!(ok(&world.client(&["remove", "--agent", "fz"])));
}

/// Whether `uid` is named in either ACL of `path` or of anything in it.
fn named_anywhere(path: &str, uid: u32) -> bool {
    let out = Command::new("find").args([path, "-xdev"]).output().unwrap();
    text(&out.stdout)
        .lines()
        .any(|at| named_users(at, "access").contains(&uid) || named_users(at, "default").contains(&uid))
}

#[test]
fn a_folder_moved_inside_the_home_is_found_and_taken_back_where_it_went() {
    let world = world_or_skip!();
    let dir = project("moved-near");
    assert!(ok(&world.grant("mva", &dir, false)));
    assert!(ok(&world.agent("mva", &format!("echo made > {dir}/made.txt"))));
    let went = format!("/home/{PERSON}/archive/2026/moved-near-renamed");
    sh(&format!(
        "set -e; mkdir -p /home/{PERSON}/archive/2026; chown -R {PERSON}: /home/{PERSON}/archive; mv {dir} {went}"
    ));
    // Moved, the agent's rights went with it: what N1(a) found.
    assert!(ok(&world.agent("mva", &format!("echo still > {went}/a.txt"))));
    assert_eq!(world.list("mva"), format!("given\trw\t{dir}\tmoved\n"));
    // Another folder made where it was is not it: given again there, refused while the first is still the agent's.
    sh(&format!("mkdir {dir}; chown {PERSON}: {dir}"));
    let again = world.grant("mva", &dir, false);
    assert!(
        !ok(&again) && said(&again).contains("since moved or removed"),
        "{}",
        said(&again)
    );
    // Remove looks for it by what it is, finds it, and takes it back there.
    let out = world.revoke("mva", &dir);
    assert!(ok(&out), "{}", said(&out));
    assert!(text(&out.stdout).contains(&format!("\nat={went}\n")), "{}", said(&out));
    let uid = id("-u", "nr-mva");
    assert!(
        !named_anywhere(&went, uid),
        "no entry of the agent's is left where it went"
    );
    assert!(!named_anywhere(&dir, uid), "nor on the folder made in its place");
    assert_eq!(
        fs::metadata(format!("{went}/made.txt")).unwrap().uid(),
        id("-u", PERSON)
    );
    assert!(!ok(&world.agent("mva", &format!("echo x > {went}/a.txt"))));
    assert_eq!(world.list("mva"), "");
}

#[test]
fn a_folder_moved_where_it_is_not_found_is_kept_until_the_person_says_where_it_is() {
    let world = world_or_skip!();
    let dir = project("moved-far");
    assert!(ok(&world.grant("mvb", &dir, false)));
    // Out of the home it was in, where nothing looks.
    let far = format!("{}/far-away", world.root.display());
    sh(&format!("mv {dir} {far}"));
    let out = world.revoke("mvb", &dir);
    assert!(ok(&out) && text(&out.stdout) == "moved\n", "{}", said(&out));
    // Nothing changed: still the agent's where it went, and listed as moved.
    assert!(ok(&world.agent("mvb", &format!("echo x > {far}/a.txt"))));
    assert_eq!(world.list("mvb"), format!("given\trw\t{dir}\tmoved\n"));
    // Another folder named as where it is now: refused, nothing changed.
    let other = project("not-it");
    let out = world.revoke_now("mvb", &dir, &["--now-at", &other]);
    assert!(!ok(&out) && said(&out).contains("is not the folder"), "{}", said(&out));
    assert_eq!(world.list("mvb"), format!("given\trw\t{dir}\tmoved\n"));
    // Deleted meanwhile, the agent keeps its user, said why.
    let out = world.client(&["remove", "--agent", "mvb"]);
    assert!(
        !ok(&out) && said(&out).contains("was moved and is not found"),
        "{}",
        said(&out)
    );
    assert!(Command::new("id").arg("nr-mvb").output().unwrap().status.success());
    // Named where it is: taken back there, and the delete goes through.
    let uid = id("-u", "nr-mvb");
    let out = world.revoke_now("mvb", &dir, &["--now-at", &far]);
    assert!(
        ok(&out) && text(&out.stdout).contains(&format!("\nat={far}\n")),
        "{}",
        said(&out)
    );
    assert!(!named_anywhere(&far, uid));
    assert_eq!(world.list("mvb"), "");
    assert!(ok(&world.client(&["remove", "--agent", "mvb"])));
    sh(&format!("rm -rf {far} {other}"));
}

#[test]
fn a_folder_deleted_is_taken_off_the_record_once_the_person_says_it_is_gone() {
    let world = world_or_skip!();
    let dir = project("deleted");
    let near = project("gone-but-found");
    assert!(ok(&world.grant("mvc", &dir, false)));
    assert!(ok(&world.grant("mvc", &near, true)));
    sh(&format!("rm -rf {dir}; mv {near} /home/{PERSON}/gone-but-found-2"));
    assert_eq!(world.revoke("mvc", &dir).stdout, b"moved\n");
    let out = world.revoke_now("mvc", &dir, &["--gone"]);
    assert!(ok(&out) && text(&out.stdout).starts_with("revoked "), "{}", said(&out));
    // Said to be gone where it is still found: taken back where it is.
    let out = world.revoke_now("mvc", &near, &["--gone"]);
    assert!(
        ok(&out) && text(&out.stdout).contains(&format!("\nat=/home/{PERSON}/gone-but-found-2\n")),
        "{}",
        said(&out)
    );
    assert!(!named_anywhere(
        &format!("/home/{PERSON}/gone-but-found-2"),
        id("-u", "nr-mvc")
    ));
    assert_eq!(world.list("mvc"), "");
    // Both said at once is no request.
    let out = world.revoke_now("mvc", &dir, &["--gone", "--now-at", &near]);
    assert!(!ok(&out));
    assert!(ok(&world.client(&["remove", "--agent", "mvc"])));
}

#[test]
fn a_folder_of_keys_is_known_by_its_birth_too_and_a_line_naming_another_folder_is_dropped() {
    let world = world_or_skip!();
    let dir = project("keys-born");
    sh(&format!(
        "set -e; mkdir -p {dir}/.aws; echo secret > {dir}/.aws/credentials; chmod 0700 {dir}/.aws; chown -R {PERSON}: {dir}"
    ));
    assert!(ok(&world.grant("kbt", &dir, false)));
    assert!(ok(&world.agent("kbt", &format!("mv {dir}/.aws {dir}/aws-old"))));
    assert!(ok(&world.revoke("kbt", &dir)));
    let record = fs::read_to_string(RECORD).unwrap();
    let line = record
        .lines()
        .find(|line| line.starts_with("skip\tkbt\t") && line.ends_with(&format!("\t{dir}")))
        .unwrap_or_else(|| panic!("a skip line for {dir}: {record}"))
        .to_string();
    let ident = line.split('\t').nth(2).unwrap();
    let parts: Vec<&str> = ident.split(':').collect();
    // A folder of keys keeps its drive and when it was seen, as a grant does: known on its drive under another fsid,
    // and by its birth once its filesystem says births.
    assert_eq!(parts.len(), 5, "{ident}");
    assert_ne!(parts[3], "-", "{ident}");
    assert!(parts[4].parse::<i64>().is_ok(), "{ident}");
    assert_ne!(
        parts[2], "-",
        "this filesystem keeps birth times, so the test can say one"
    );
    // The same filesystem and inode, born at another time: what a line says once its folder is deleted and the inode
    // given to a folder made later. That folder is not the one of keys.
    let reused = format!("{}:{}:1.000000000:-:-", parts[0], parts[1]);
    fs::write(RECORD, record.replace(&line, &line.replace(ident, &reused))).unwrap();
    assert!(ok(&world.grant("kbt", &dir, false)));
    assert!(ok(&world.agent("kbt", &format!("cat {dir}/aws-old/credentials"))));
    let after = fs::read_to_string(RECORD).unwrap();
    assert!(
        !after.contains(&reused),
        "the line naming another folder is dropped: {after}"
    );
    // Its own line, born when it was, still leaves it out.
    assert!(ok(&world.revoke("kbt", &dir)));
    let after = fs::read_to_string(RECORD).unwrap();
    fs::write(RECORD, format!("{after}{line}\n")).unwrap();
    assert!(ok(&world.grant("kbt", &dir, false)));
    assert!(!ok(&world.agent("kbt", &format!("cat {dir}/aws-old/credentials"))));
    assert!(ok(&world.revoke("kbt", &dir)));
}

#[test]
fn nothing_starts_as_an_agent_and_nothing_is_given_it_while_it_is_being_removed() {
    let world = world_or_skip!();
    let dir = project("removing");
    let other = project("removing-other");
    // A tree its removal takes a while to walk, so a command can be asked for in the middle of it.
    sh(&format!(
        "set -e; mkdir -p {dir}/many; cd {dir}/many; seq -f f%g 1 40000 | xargs touch; chown -R {PERSON}: {dir}"
    ));
    assert!(ok(&world.grant("rmv", &dir, false)));
    assert!(ok(&world.agent("rmv", "true")));
    let remover = thread::spawn(move || world.client(&["remove", "--agent", "rmv"]));
    // Seen from outside: the agent's lock held alone, which only its removal does.
    let lock = std::ffi::CString::new("/var/lib/nouride-run/removing/rmv.lock").unwrap();
    let held = || {
        let fd = unsafe { libc::open(lock.as_ptr(), libc::O_RDONLY | libc::O_CLOEXEC) };
        if fd < 0 {
            return false;
        }
        let busy = unsafe { libc::flock(fd, libc::LOCK_SH | libc::LOCK_NB) } != 0;
        unsafe { libc::close(fd) };
        busy
    };
    let started = std::time::Instant::now();
    while !held() {
        assert!(!remover.is_finished(), "the removal was over before it was seen");
        assert!(
            started.elapsed() < std::time::Duration::from_secs(20),
            "the removal never held the lock"
        );
    }
    // Marked removed while it is under way: a helper killed between `userdel` and its end leaves the mark. Written the
    // moment after the lock is held: looked for until it is there, before the removal is over.
    let marked = std::time::Instant::now();
    while fs::read_to_string("/var/lib/nouride-run/removing/rmv.lock").unwrap() != "removed\n" {
        assert!(
            !remover.is_finished() && marked.elapsed() < std::time::Duration::from_secs(5),
            "not marked removed while under way"
        );
    }
    let late = world.agent("rmv", &format!("touch {dir}/late"));
    let given = world.grant("rmv", &other, false);
    let removed = remover.join().unwrap();
    assert!(ok(&removed), "{}", said(&removed));
    assert!(
        !ok(&late) && said(&late).contains("rmv is being removed"),
        "{}",
        said(&late)
    );
    assert!(
        !ok(&given) && said(&given).contains("rmv is being removed"),
        "{}",
        said(&given)
    );
    assert!(!Path::new(&format!("{dir}/late")).exists());
    assert!(!Command::new("id").arg("nr-rmv").output().unwrap().status.success());
    assert!(
        !fs::read_to_string(RECORD).unwrap().contains("\trmv\t"),
        "nothing given was left"
    );
    sh(&format!("rm -rf {dir} {other}"));
}

/// The daemon's view, where `path` is read-only as `ProtectSystem=strict` leaves it, and a grant asked from there.
fn grant_in_daemon_view(world: &World, agent: &str, path: &str) -> Output {
    let script = format!(
        "mount --bind {path} {path} && mount -o remount,ro,bind {path} \
         && exec setpriv --reuid={uid} --regid={gid} --clear-groups {BIN} grant --socket {socket} --agent {agent} -- {path}",
        uid = world.service_uid,
        gid = world.service_gid,
        socket = world.socket.display(),
    );
    Command::new("unshare")
        .args(["--mount", "--propagation", "private", "sh", "-c", &script])
        .output()
        .unwrap()
}

#[test]
fn a_folder_moved_under_a_name_that_breaks_a_line_puts_nothing_of_it_in_the_record_or_the_unit() {
    let world = world_or_skip!();
    // An agent with write on the tree around another agent's folder renames it under a name of its choosing, and makes
    // that folder's take-back stuck: what the helper then writes must hold nothing of that name.
    let cases: [(&str, String, &str); 2] = [
        ("inj", "/srv/nr-inj".to_string(), "x\nExecStartPre=+/srv/nr-inj-run"),
        ("int", format!("/home/{PERSON}/nr-int"), "x\tpassed\tint\t7\t"),
    ];
    for (agent, dir, name) in cases {
        sh(&format!(
            "set -e; rm -rf {dir}; mkdir -p {dir}; chown {PERSON}: {dir}; rm -f {RELOADS}"
        ));
        let opened = dir.starts_with("/srv");
        let given = if opened {
            grant_in_daemon_view(world, agent, &dir)
        } else {
            world.grant(agent, &dir, false)
        };
        assert!(ok(&given), "{agent}: {}", said(&given));
        assert!(ok(&world.agent(
            agent,
            &format!("p={dir}/deep; i=0; while [ $i -lt 520 ]; do p=$p/d; i=$((i+1)); done; mkdir -p $p")
        )));
        let parent = Path::new(&dir).parent().unwrap().join(name);
        fs::create_dir_all(&parent).unwrap();
        fs::rename(&dir, parent.join("run")).unwrap();
        let out = world.revoke(agent, &dir);
        assert!(ok(&out), "{agent}: {}", said(&out));
        assert!(text(&out.stdout).contains("stuck="), "{agent}: {}", said(&out));
        assert!(
            !text(&out.stdout).contains(name) && !text(&out.stdout).contains("ExecStartPre"),
            "{agent}: {}",
            said(&out)
        );
        let record = fs::read_to_string(RECORD).unwrap();
        assert!(
            !record.contains(name) && !record.contains("ExecStartPre"),
            "{agent}: the record holds nothing of the name: {record}"
        );
        // Kept where it was given: found again by what it is, never by its path.
        assert_eq!(
            world.list(agent),
            format!("given\trw\t{dir}\tstuck={}\n", stuck_of(&out)),
            "{agent}"
        );
        if opened {
            let drop_in = fs::read_to_string(DROP_IN).unwrap();
            assert!(
                !drop_in.contains("ExecStartPre"),
                "{agent}: the unit holds nothing of the name: {drop_in}"
            );
        }
        // The person clears what is stuck: taken back whole where it went, the record and the unit as they were.
        sh(&format!("rm -rf '{}'", parent.join("run").join("deep").display()));
        assert!(ok(&world.revoke(agent, &dir)));
        assert_eq!(world.list(agent), "");
        fs::remove_dir_all(&parent).unwrap();
    }
}

/// How much a take-back said was stuck.
fn stuck_of(out: &Output) -> u64 {
    text(&out.stdout)
        .split_whitespace()
        .find_map(|word| word.strip_prefix("stuck="))
        .and_then(|n| n.parse().ok())
        .unwrap_or(0)
}

#[test]
fn where_it_is_now_through_a_link_is_held_to_plain_text_as_what_was_typed() {
    let world = world_or_skip!();
    let dir = project("now-at-link");
    assert!(ok(&world.grant("nal", &dir, false)));
    let odd = format!("/home/{PERSON}/odd\nname");
    fs::create_dir_all(&odd).unwrap();
    fs::rename(&dir, format!("{odd}/now-at-link")).unwrap();
    let link = format!("/home/{PERSON}/plain-link");
    let _ = fs::remove_file(&link);
    std::os::unix::fs::symlink(format!("{odd}/now-at-link"), &link).unwrap();
    let out = world.revoke_now("nal", &dir, &["--now-at", &link]);
    assert!(!ok(&out), "{}", said(&out));
    assert!(
        said(&out).contains("is not a folder's full path in plain text"),
        "{}",
        said(&out)
    );
    assert_eq!(world.list("nal"), format!("given\trw\t{dir}\tmoved\n"));
    // Moved back by the person, it is taken back where it was given.
    fs::rename(format!("{odd}/now-at-link"), &dir).unwrap();
    assert!(ok(&world.revoke("nal", &dir)));
    fs::remove_file(&link).unwrap();
    fs::remove_dir_all(&odd).unwrap();
}

#[test]
fn a_take_back_the_disk_refuses_keeps_the_grant_and_the_user_where_the_persons_files_still_name_the_agent() {
    let world = world_or_skip!();
    // Only the person's files, each with the agent's entry the grant gave: nothing the agent made to hand over.
    let dir = project("ro-take");
    assert!(ok(&world.grant("rot", &dir, false)));
    let uid = id("-u", "nr-rot");
    assert!(named_anywhere(&dir, uid));
    // The folder's filesystem read-only now, as a NAS that went read-only or a disk remounted after errors.
    sh(&format!("mount --bind {dir} {dir} && mount -o remount,ro,bind {dir}"));
    let out = world.revoke("rot", &dir);
    let stuck = stuck_of(&out);
    assert!(stuck > 0, "the entries left are stuck, not only left: {}", said(&out));
    assert_eq!(world.list("rot"), format!("given\trw\t{dir}\tstuck={stuck}\n"));
    // Deleted: refused, its user kept while its entries are on the person's files.
    assert!(!ok(&world.client(&["remove", "--agent", "rot"])));
    assert!(Command::new("id").arg("nr-rot").output().unwrap().status.success());
    // Writable again: taken back whole, and the delete goes through.
    sh(&format!("umount {dir}"));
    let out = world.revoke("rot", &dir);
    assert!(text(&out.stdout).contains("stuck=0"), "{}", said(&out));
    assert!(!named_anywhere(&dir, uid));
    assert!(ok(&world.client(&["remove", "--agent", "rot"])));
}

#[test]
fn a_folder_on_a_drive_not_connected_is_said_offline_never_let_go_and_its_user_kept() {
    let world = world_or_skip!();
    let mount = format!("/mnt/nr-drive-{}", std::process::id());
    let dir = format!("{mount}/photos");
    // A drive of its own, by its source's name, as a real one is by its UUID.
    let source = format!("nrdrive-ofl-{}", std::process::id());
    sh(&format!("set -e; mkdir -p {mount}; mount -t tmpfs -o mode=0755 {source} {mount}; mkdir {dir}; echo p > {dir}/p.txt; chown -R {PERSON}: {dir}"));
    assert!(ok(&world.grant("ofl", &dir, false)));
    // The drive taken away: its folder is no more found than a moved one, and is said to be offline.
    sh(&format!("umount {mount}"));
    assert_eq!(world.list("ofl"), format!("given\trw\t{dir}\toffline\n"));
    let out = world.revoke("ofl", &dir);
    assert!(ok(&out), "{}", said(&out));
    assert_eq!(text(&out.stdout), "offline\n");
    // Never let go as gone: back, its files would bear the agent's entries for the next user of its number.
    let gone = world.revoke_now("ofl", &dir, &["--gone"]);
    assert!(
        !ok(&gone) && said(&gone).contains("is not connected"),
        "{}",
        said(&gone)
    );
    assert_eq!(world.list("ofl"), format!("given\trw\t{dir}\toffline\n"));
    let out = world.client(&["remove", "--agent", "ofl"]);
    assert!(
        !ok(&out) && said(&out).contains("on a drive that is not connected"),
        "{}",
        said(&out)
    );
    assert!(Command::new("id").arg("nr-ofl").output().unwrap().status.success());
    // Connected again, under another device number: the drive is there, so it is no longer offline. This one is empty
    // (a tmpfs keeps nothing), so the folder is moved, and the person may say it is gone: there is a way out.
    sh(&format!("mount -t tmpfs -o mode=0755 {source} {mount}"));
    assert_eq!(world.list("ofl"), format!("given\trw\t{dir}\tmoved\n"));
    let gone = world.revoke_now("ofl", &dir, &["--gone"]);
    assert!(ok(&gone), "{}", said(&gone));
    assert_eq!(world.list("ofl"), "");
    assert!(ok(&world.client(&["remove", "--agent", "ofl"])));
    sh(&format!("umount {mount}"));
}

#[test]
fn a_folder_on_a_drive_gone_for_good_is_let_go_and_never_while_it_is_connected() {
    let world = world_or_skip!();
    let mount = format!("/mnt/nr-dead-{}", std::process::id());
    let dir = format!("{mount}/photos");
    let source = format!("nrdrive-dead-{}", std::process::id());
    sh(&format!(
        "set -e; mkdir -p {mount}; mount -t tmpfs -o mode=0755 {source} {mount}; mkdir {dir}; chown -R {PERSON}: {dir}"
    ));
    assert!(ok(&world.grant("ded", &dir, false)));
    // Connected: not gone, whatever the person says; its folder is taken back as it is.
    let refused = world.revoke_now("ded", &dir, &["--drive-gone"]);
    assert!(
        !ok(&refused) && said(&refused).contains("is connected, so it is not gone"),
        "{}",
        said(&refused)
    );
    assert_eq!(world.list("ded"), format!("given\trw\t{dir}\n"));
    // Not connected, and said to be gone for good: off the list while the drive is away.
    sh(&format!("umount {mount}"));
    let gone = world.revoke_now("ded", &dir, &["--drive-gone"]);
    assert!(ok(&gone), "{}", said(&gone));
    assert_eq!(text(&gone.stdout), "revoked changed=0 left=0 stuck=0\n");
    assert_eq!(world.list("ded"), "");
    // Named again while the drive is still away: nothing of it is taken out of its line to answer.
    assert_eq!(text(&world.revoke("ded", &dir).stdout), "absent\n");
    // It came back after all: listed again, its rights there working again, and taken back as any grant is. (A tmpfs
    // keeps nothing, so the folder is not there: moved, said gone.)
    sh(&format!("mount -t tmpfs -o mode=0755 {source} {mount}"));
    assert_eq!(world.list("ded"), format!("given\trw\t{dir}\tmoved\n"));
    assert!(ok(&world.revoke_now("ded", &dir, &["--gone"])));
    assert_eq!(world.list("ded"), "");
    // Let go again, and the drive away: it holds the agent's deletion up no more than a folder said deleted.
    sh(&format!("set -e; mkdir {dir}; chown -R {PERSON}: {dir}"));
    assert!(ok(&world.grant("ded", &dir, false)));
    sh(&format!("umount {mount}"));
    assert!(ok(&world.revoke_now("ded", &dir, &["--drive-gone"])));
    let out = world.client(&["remove", "--agent", "ded"]);
    assert!(ok(&out), "{}", said(&out));
}

#[test]
fn a_drive_let_go_under_a_home_hands_back_what_it_passed_through_the_home() {
    // A NAS mounted under a 0750 home: the agent was given `--x` on the home to reach it. Said gone for good, the home
    // kept that entry with no grant listed.
    let world = world_or_skip!();
    let mount = format!("/home/{PERSON}/nas-{}", std::process::id());
    let dir = format!("{mount}/photos");
    // The drive's root is the person's, 0750: the agent is passed through it too.
    sh(&format!(
        "set -e; mkdir -p {mount}; mount -t tmpfs -o mode=0750,uid=$(id -u {PERSON}),gid=$(id -g {PERSON}) nrdrive-home-{} {mount}; mkdir {dir}; chown -R {PERSON}: {dir}",
        std::process::id()
    ));
    assert!(ok(&world.grant("dgh", &dir, false)));
    let agent = id("-u", "nr-dgh");
    assert!(named_users(&format!("/home/{PERSON}"), "access").contains(&agent));
    sh(&format!("umount {mount}"));
    assert!(ok(&world.revoke_now("dgh", &dir, &["--drive-gone"])));
    assert!(!named_users(&format!("/home/{PERSON}"), "access").contains(&agent));
    // What it passed on the drive's own root stays with its let-go line: the empty folder under it is not that root.
    let record = fs::read_to_string(RECORD).unwrap();
    assert!(
        record
            .lines()
            .any(|line| line.starts_with("passed\tdgh\t") && line.ends_with(&format!("\t{mount}"))),
        "{record}"
    );
    assert!(ok(&world.client(&["remove", "--agent", "dgh"])));
    sh(&format!("rmdir {mount}"));
}

#[test]
fn a_group_left_without_its_user_does_not_hold_the_agent_up() {
    // A helper stopped between `groupadd` and `useradd`, or `userdel` under `USERGROUPS_ENAB no`, left `nr-<id>`: the
    // next `groupadd` of that name was refused, for good.
    let world = world_or_skip!();
    sh("groupadd --system nr-lft");
    let out = world.agent("lft", "true");
    assert!(ok(&out), "{}", said(&out));
    assert_eq!(id("-g", "nr-lft"), id("-u", "nr-lft"));
    assert!(ok(&world.client(&["remove", "--agent", "lft"])));
}

#[test]
fn a_drive_mounted_somewhere_else_is_looked_in_there() {
    let world = world_or_skip!();
    let first = format!("/mnt/nr-here-{}", std::process::id());
    let then = format!("/mnt/nr-there-{}", std::process::id());
    let source = format!("nrdrive-mv-{}", std::process::id());
    sh(&format!("set -e; mkdir -p {first} {then}; mount -t tmpfs -o mode=0755 {source} {first}; mkdir {first}/proj; chown -R {PERSON}: {first}/proj"));
    assert!(ok(&world.grant("mvd", &format!("{first}/proj"), false)));
    // The same drive, now mounted at another place and no longer at the first.
    sh(&format!("set -e; mount --bind {first} {then}; umount {first}"));
    let out = world.revoke("mvd", &format!("{first}/proj"));
    assert!(ok(&out), "{}", said(&out));
    assert!(
        text(&out.stdout).contains(&format!("at={then}/proj\n")),
        "{}",
        text(&out.stdout)
    );
    assert_eq!(world.list("mvd"), "");
    assert!(ok(&world.client(&["remove", "--agent", "mvd"])));
    sh(&format!("umount {then}"));
}

#[test]
fn a_new_agent_user_is_given_a_number_in_the_agents_own_range_beside_no_subordinate_ids() {
    // In the system accounts' range, the next package's `adduser --system` took a removed agent's number.
    let world = world_or_skip!();
    let held = std::fs::read_to_string("/etc/subuid").ok();
    sh("echo 'nr-test-sub:65536:5' >> /etc/subuid");
    assert!(ok(&world.agent("rng", "true")));
    let uid = id("-u", "nr-rng");
    let gid = id("-g", "nr-rng");
    match held {
        Some(text) => std::fs::write("/etc/subuid", text).unwrap(),
        None => drop(std::fs::remove_file("/etc/subuid")),
    }
    assert!((65541..=99999).contains(&uid), "{uid}");
    // Its own group under the same number, not one of the system accounts' a package's group could take again.
    assert_eq!(gid, uid);
    assert!(ok(&world.client(&["remove", "--agent", "rng"])));
    let group = Command::new("getent").args(["group", "nr-rng"]).output().unwrap();
    assert!(!group.status.success(), "the agent's group is gone with it");
}

#[test]
fn an_agent_made_with_a_system_number_keeps_it_taken_once_removed() {
    // Made by a release before agents had numbers of their own: one of the system accounts', which the next package's
    // `adduser --system` took once it was given back.
    let world = world_or_skip!();
    sh("useradd --system --uid 940 --user-group --groups nr-agents --comment 'nouride agent old' --no-create-home --shell /bin/sh nr-old");
    let out = world.client(&["remove", "--agent", "old"]);
    assert!(ok(&out), "{}", said(&out));
    assert!(!Command::new("id").arg("nr-old").output().unwrap().status.success());
    let kept = text(&Command::new("getent").args(["passwd", "940"]).output().unwrap().stdout);
    assert!(
        kept.starts_with("nr-gone-940:") && kept.trim_end().ends_with("nologin"),
        "{kept}"
    );
    assert!(!kept.contains("nouride agent old"), "{kept}");
    let group = text(&Command::new("getent").args(["group", "940"]).output().unwrap().stdout);
    assert!(group.starts_with("nr-gone-940:"), "{group}");
    let groups = text(&Command::new("id").args(["-Gn", "nr-gone-940"]).output().unwrap().stdout);
    assert_eq!(groups.trim(), "nr-gone-940");
    let status = text(
        &Command::new("passwd")
            .args(["-S", "nr-gone-940"])
            .output()
            .unwrap()
            .stdout,
    );
    assert_eq!(status.split(' ').nth(1), Some("L"), "{status}");
    sh("userdel nr-gone-940");
}

#[test]
fn an_agent_removed_has_nothing_started_as_it_again_until_it_is_made_again() {
    let world = world_or_skip!();
    assert!(ok(&world.agent("tmb", "true")));
    let first = id("-u", "nr-tmb");
    let out = world.client(&["remove", "--agent", "tmb"]);
    assert!(ok(&out), "{}", said(&out));
    // A run still on its way, or asked for by anything that kept the id: refused, and no user made again.
    let late = world.agent("tmb", "true");
    assert!(
        !ok(&late) && said(&late).contains("tmb was removed: nothing runs as it until it is made again"),
        "{}",
        said(&late)
    );
    assert!(!Command::new("id").arg("nr-tmb").output().unwrap().status.success());
    // An agent never run, removed: absent, and refused after it all the same.
    let out = world.client(&["remove", "--agent", "tmz"]);
    assert_eq!(text(&out.stdout), "absent\n", "{}", said(&out));
    assert!(!ok(&world.agent("tmz", "true")));
    // Made again by the daemon: it runs, under a number never given to an agent before.
    assert!(ok(&world.client(&["made", "--agent", "tmb"])));
    assert!(ok(&world.agent("tmb", "true")));
    let again = id("-u", "nr-tmb");
    assert!(again > first, "uid {again} is above {first}, never given again");
}

#[test]
fn a_removal_waits_for_what_is_starting_for_a_time_then_is_refused() {
    let world = world_or_skip!();
    assert!(ok(&world.agent("twt", "true")));
    // Held shared, as a grant walking a drive that hangs holds it.
    let lock = fs::OpenOptions::new()
        .read(true)
        .open("/var/lib/nouride-run/removing/twt.lock")
        .unwrap();
    assert_eq!(
        unsafe { libc::flock(std::os::fd::AsRawFd::as_raw_fd(&lock), libc::LOCK_SH) },
        0
    );
    let started = std::time::Instant::now();
    let out = world.client(&["remove", "--agent", "twt"]);
    assert!(
        !ok(&out) && said(&out).contains("is still being started after 30 seconds"),
        "{}",
        said(&out)
    );
    assert!(started.elapsed() < std::time::Duration::from_secs(60));
    assert!(Command::new("id").arg("nr-twt").output().unwrap().status.success());
    drop(lock);
    assert!(ok(&world.client(&["remove", "--agent", "twt"])));
}
