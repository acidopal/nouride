//! `root`: what root installed, brought to the release the install carries, by this helper, from files that release
//! signed.
//!
//! `nouride update` runs as the service account and swaps what that account owns. What root put in place stayed at the
//! release that last ran `install.sh`: this helper, its two units, the daemon's unit, the system packages' half and
//! the `nouride` launcher. A daemon then asked an older helper for what it did not know, every artifact was "not
//! there", and the way out was a person running the installer as root after each update.
//!
//! So the daemon asks, and this does it, on three rules:
//!
//! - **Only what a release signed.** The manifest in the install's `run/` is checked against a key compiled in
//!   (`manifest.rs`), and each file against the manifest, before anything is written. Every file is opened once, no
//!   link followed, and what is checked is what is written: the directory is the service account's, and what is there
//!   may change between two reads.
//! - **Nothing from the request.** It says `check` or `install` and no more. Where the install is, who the service
//!   account is and what the units are written with come from root's own file (`FACTS`), which `install.sh` wrote; the
//!   destinations are fixed here. A unit is the release's template written with those values (`template.rs`).
//! - **Units before the binary, and never older.** A newer helper under an older unit refused every command (a state
//!   folder that unit kept read-only), so the units go first, systemd reads them again, and then the binary is renamed
//!   into place: a command already running keeps the file it started with. A set from a release older than the one
//!   installed is refused, so a signed set from before a fix cannot be played back to undo it.
//!
//! What it replaces is kept in its state folder (`previous/`).

use crate::folder_record::STATE;
use crate::manifest::{self, Manifest, Release};
use crate::template::{self, Facts};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Root's file of this machine's values, written by `install.sh` (`FACTS_FILE` in the daemon's `template.ts`).
const FACTS: &str = "/etc/nouride/install.conf";
/// The manifest and its signature, in the install's `run/`.
const MANIFEST: &str = "root.manifest";
const SIGNATURE: &str = "root.manifest.sig";
/// The manifest last installed, beside the binary: what a later set is compared with.
const INSTALLED: &str = "installed.manifest";
/// No file of the set is larger: the binary is about a megabyte, the rest text.
const MAX_BINARY: u64 = 32 * 1024 * 1024;
const MAX_TEXT: u64 = 1024 * 1024;
/// How long an install waits for another one to end before it is refused.
const WAITS: Duration = Duration::from_secs(60);

/// Where everything is. The system's own, fixed; a test's, under a folder of its own.
pub struct Places {
    pub facts: PathBuf,
    /// `/etc/systemd/system`.
    pub units: PathBuf,
    /// Where the binary and the installed manifest are.
    pub helper: PathBuf,
    /// The system packages' half, where `install.sh --allow-packages` put it.
    pub pkg: PathBuf,
    pub launcher: PathBuf,
    pub state: PathBuf,
}

impl Places {
    pub fn system() -> Places {
        Places {
            facts: PathBuf::from(FACTS),
            units: PathBuf::from("/etc/systemd/system"),
            helper: PathBuf::from("/usr/local/lib/nouride-run"),
            pkg: PathBuf::from("/usr/local/lib/nouride-pkg"),
            launcher: PathBuf::from("/usr/local/bin/nouride"),
            state: PathBuf::from(STATE),
        }
    }
}

/// The machine's systemd, as this asks of it.
pub trait System {
    /// Its version, where it says one.
    fn version(&self) -> Option<u32>;
    /// `daemon-reload`: the units as written apply from each one's next start.
    fn reload(&self) -> bool;
    /// A socket unit whose text changed, taken up now if it is running. What it already accepted runs on.
    fn restart(&self, unit: &str) -> bool;
}

/// `systemctl`, with nothing of the daemon's environment.
pub struct Systemctl;

impl Systemctl {
    fn run(args: &[&str]) -> Option<std::process::Output> {
        let program = ["/usr/bin/systemctl", "/bin/systemctl"]
            .into_iter()
            .find(|path| Path::new(path).exists())?;
        Command::new(program)
            .args(args)
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
    }
}

impl System for Systemctl {
    fn version(&self) -> Option<u32> {
        let out = Self::run(&["--version"])?;
        systemd_version(&String::from_utf8_lossy(&out.stdout))
    }
    fn reload(&self) -> bool {
        Self::run(&["daemon-reload"]).is_some_and(|out| out.status.success())
    }
    fn restart(&self, unit: &str) -> bool {
        Self::run(&["try-restart", unit]).is_some_and(|out| out.status.success())
    }
}

/// `systemd 252 (252.30-1~deb12u2)` is 252.
fn systemd_version(text: &str) -> Option<u32> {
    let rest = text.lines().next()?.strip_prefix("systemd ")?;
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    rest[..digits].parse().ok()
}

/// Where a file of the set goes, and how. In the order things are installed: units, the packages' half, the launcher,
/// and the binary last.
struct Part {
    to: PathBuf,
    mode: u32,
    /// Written with this machine's values, not copied.
    template: bool,
    order: u8,
    /// The system packages' half: only where it was installed.
    pkg: bool,
    /// A socket unit, taken up at once when its text changes.
    socket: Option<&'static str>,
}

/// The part a path of the set is, or none for one this helper does not install: a later release's.
fn part(places: &Places, path: &str) -> Option<Part> {
    let unit = |name: &'static str, template: bool, pkg: bool, socket: bool| Part {
        to: places.units.join(name),
        mode: 0o644,
        template,
        order: 0,
        pkg,
        socket: socket.then_some(name),
    };
    Some(match path {
        "root/nouride-run.socket.in" => unit("nouride-run.socket", true, false, true),
        "root/nouride-run@.service.in" => unit("nouride-run@.service", true, false, false),
        "root/nouride.service.in" => unit("nouride.service", true, false, false),
        "root/pkg/systemd/nouride-pkg.socket" => unit("nouride-pkg.socket", true, true, true),
        "root/pkg/systemd/nouride-pkg@.service" => unit("nouride-pkg@.service", false, true, false),
        "root/pkg/nouride-pkg" => Part {
            to: places.pkg.join("nouride-pkg"),
            mode: 0o755,
            template: false,
            order: 1,
            pkg: true,
            socket: None,
        },
        "root/nouride.launcher.in" => Part {
            to: places.launcher.clone(),
            mode: 0o755,
            template: true,
            order: 2,
            pkg: false,
            socket: None,
        },
        "nouride-run" => Part {
            to: places.helper.join("nouride-run"),
            mode: 0o755,
            template: false,
            order: 3,
            pkg: false,
            socket: None,
        },
        _ => {
            let name = path.strip_prefix("root/pkg/backends/")?;
            let stem = name.strip_suffix(".sh")?;
            let plain = !stem.is_empty()
                && stem
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
            return plain.then(|| Part {
                to: places.pkg.join("backends").join(name),
                mode: 0o644,
                template: false,
                order: 1,
                pkg: true,
                socket: None,
            });
        }
    })
}

/// One file to have in place: what it must hold, and what holds its place now.
struct Step {
    to: PathBuf,
    bytes: Vec<u8>,
    mode: u32,
    order: u8,
    unit: bool,
    socket: Option<&'static str>,
    /// What is there now; none where nothing is.
    now: Option<Vec<u8>>,
    /// A backend the release no longer carries: taken away, not written.
    gone: bool,
}

impl Step {
    fn current(&self) -> bool {
        if self.gone {
            return false;
        }
        let mode = fs::metadata(&self.to)
            .map(|meta| meta.permissions().mode() & 0o7777)
            .ok();
        self.now.as_deref() == Some(&self.bytes[..]) && mode == Some(self.mode)
    }
}

/// What the install carries against what is installed.
struct Plan {
    carried: Manifest,
    installed: Option<Release>,
    steps: Vec<Step>,
    /// Paths the release lists and this helper does not install: a later helper's to do.
    unknown: Vec<String>,
    manifest: Vec<u8>,
    signature: Vec<u8>,
}

/// Why there is no plan: nothing signed to compare with (`None`), or something wrong, said.
enum NoPlan {
    /// The install carries no signed set: a build of one's own.
    Nothing,
    Refused(String),
}

/// A file read once, whole: a regular file, no link followed at its name, no larger than `max`. None where there is none.
fn read_once(path: &Path, max: u64) -> Result<Option<Vec<u8>>, String> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("{}: {err}", path.display())),
    };
    let meta = file.metadata().map_err(|err| format!("{}: {err}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a file", path.display()));
    }
    if meta.len() > max {
        return Err(format!(
            "{} is larger than anything a release carries there",
            path.display()
        ));
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(|err| format!("{}: {err}", path.display()))?;
    if bytes.len() as u64 > max {
        return Err(format!(
            "{} is larger than anything a release carries there",
            path.display()
        ));
    }
    Ok(Some(bytes))
}

/// The release last installed, from the manifest kept beside the binary. Root's own file: read, not checked again.
fn installed_release(places: &Places) -> Option<Release> {
    let bytes = read_once(&places.helper.join(INSTALLED), MAX_TEXT).ok()??;
    manifest::parse(std::str::from_utf8(&bytes).ok()?)
        .ok()
        .map(|read| read.release)
}

fn plan(places: &Places, system: &dyn System, keys: &[[u8; 32]]) -> Result<Plan, NoPlan> {
    let refused = |why: String| NoPlan::Refused(why);
    let Some(values) = read_once(&places.facts, MAX_TEXT).map_err(refused)? else {
        return Err(NoPlan::Refused(format!(
            "this install has no {}, which only install.sh writes: run install.sh once as root, and later updates need no one",
            places.facts.display()
        )));
    };
    let mut facts: Facts = template::parse_facts(&String::from_utf8_lossy(&values));
    let Some(dir) = facts
        .get("dir")
        .and_then(|dirs| dirs.first())
        .filter(|dir| dir.starts_with('/'))
    else {
        return Err(NoPlan::Refused(format!(
            "{} names no install directory: run install.sh again",
            places.facts.display()
        )));
    };
    let run = Path::new(dir).join("run");
    let Some(manifest) = read_once(&run.join(MANIFEST), MAX_TEXT).map_err(refused)? else {
        return Err(NoPlan::Nothing);
    };
    let signature = read_once(&run.join(SIGNATURE), MAX_TEXT)
        .map_err(refused)?
        .unwrap_or_default();
    if !manifest::signed(&manifest, &signature, keys) {
        return Err(NoPlan::Refused(format!(
            "{} is not signed by a release key: nothing of it is installed",
            run.join(MANIFEST).display()
        )));
    }
    let carried = manifest::parse(&String::from_utf8_lossy(&manifest)).map_err(refused)?;
    // The systemd this machine has now, which the values file never records: a unit carries only what it knows.
    match system.version() {
        Some(version) => facts.insert("systemd".into(), vec![version.to_string()]),
        None => facts.remove("systemd"),
    };
    let has_pkg = places.units.join("nouride-pkg.socket").exists();
    let mut steps = Vec::new();
    let mut unknown = Vec::new();
    let mut backends = Vec::new();
    for (path, hash) in &carried.files {
        let Some(part) = part(places, path) else {
            unknown.push(path.clone());
            continue;
        };
        if part.pkg && !has_pkg {
            continue;
        }
        let max = if part.order == 3 { MAX_BINARY } else { MAX_TEXT };
        let tampered = || {
            NoPlan::Refused(format!(
                "{} is not the file the release signed: nothing of it is installed",
                run.join(path).display()
            ))
        };
        let source = read_once(&run.join(path), max)
            .map_err(|_| tampered())?
            .ok_or_else(tampered)?;
        if manifest::digest(&source) != *hash {
            return Err(tampered());
        }
        let bytes = if part.template {
            let text = String::from_utf8(source).map_err(|_| tampered())?;
            template::render(&text, &facts)
                .map_err(|why| {
                    NoPlan::Refused(format!("{why} ({path}): run install.sh once as root, which records it"))
                })?
                .into_bytes()
        } else {
            source
        };
        if part.to.starts_with(places.pkg.join("backends")) {
            backends.push(part.to.clone());
        }
        let now = read_once(&part.to, max.max(bytes.len() as u64)).ok().flatten();
        steps.push(Step {
            unit: part.order == 0,
            to: part.to,
            bytes,
            mode: part.mode,
            order: part.order,
            socket: part.socket,
            now,
            gone: false,
        });
    }
    // A backend installed that this release no longer carries: taken away, as install.sh takes the whole folder.
    if has_pkg && !backends.is_empty() {
        for entry in fs::read_dir(places.pkg.join("backends"))
            .into_iter()
            .flatten()
            .flatten()
        {
            let path = entry.path();
            if path.extension().is_some_and(|ext| ext == "sh") && !backends.contains(&path) {
                steps.push(Step {
                    to: path,
                    bytes: Vec::new(),
                    mode: 0,
                    order: 1,
                    unit: false,
                    socket: None,
                    now: None,
                    gone: true,
                });
            }
        }
    }
    steps.sort_by(|a, b| (a.order, &a.to).cmp(&(b.order, &b.to)));
    Ok(Plan {
        carried,
        installed: installed_release(places),
        steps,
        unknown,
        manifest,
        signature,
    })
}

impl Plan {
    /// Whether what is installed is from a later release than the one carried, or serves more than its helper does:
    /// the daemon a rollback put back. Nothing is behind then, and nothing of the carried set is installed.
    fn newer(&self) -> bool {
        self.installed.is_some_and(|installed| installed > self.carried.release)
            || self.carried.level < crate::request::PROTOCOL
    }

    fn releases(&self) -> String {
        format!(
            "release carried={} installed={}\n",
            self.carried.release,
            self.installed
                .map_or("unknown".to_string(), |release| release.to_string())
        )
    }
}

/// `check`: what the install carries against what is installed, a line each. Changes nothing.
///
///   release carried=0.8.66 installed=0.8.65
///   state behind                   current | behind | newer | none | refused
///   why …                          with `refused`
///   behind /etc/systemd/system/nouride.service
///   current /usr/local/lib/nouride-run/nouride-run
///   unknown root/later.in          listed by the release, not installed by this helper
pub fn check(places: &Places, system: &dyn System, keys: &[[u8; 32]]) -> String {
    let plan = match plan(places, system, keys) {
        Ok(plan) => plan,
        Err(NoPlan::Nothing) => return "state none\n".into(),
        Err(NoPlan::Refused(why)) => return format!("state refused\nwhy {why}\n"),
    };
    let mut out = plan.releases();
    if plan.newer() {
        out.push_str("state newer\n");
        return out;
    }
    let behind = plan.steps.iter().any(|step| !step.current());
    out.push_str(if behind { "state behind\n" } else { "state current\n" });
    for step in &plan.steps {
        out.push_str(&format!(
            "{} {}\n",
            if step.current() { "current" } else { "behind" },
            step.to.display()
        ));
    }
    for path in &plan.unknown {
        out.push_str(&format!("unknown {path}\n"));
    }
    out
}

/// `install`: everything behind brought to the carried release. What it did, a line each, or why nothing was done.
pub fn install(places: &Places, system: &dyn System, keys: &[[u8; 32]]) -> Result<String, String> {
    let _lock = lock(&places.state)?;
    let plan = match plan(places, system, keys) {
        Ok(plan) => plan,
        Err(NoPlan::Nothing) => return Err("this install carries no signed list of what root installs (a build of one's own): install.sh is what installs it".into()),
        Err(NoPlan::Refused(why)) => return Err(why),
    };
    let mut out = plan.releases();
    if plan.newer() {
        return Err(format!(
            "what root installed here is from a later release ({}) than the one this Nouride carries ({}): it is left as it is, and serves this one",
            plan.installed.map_or("unknown".to_string(), |release| release.to_string()),
            plan.carried.release
        ));
    }
    let previous = places.state.join("previous");
    let mut reload = false;
    let mut restart = Vec::new();
    let mut reloaded = false;
    for step in &plan.steps {
        // Units are done: systemd reads them before anything they are for is replaced.
        if step.order > 0 && reload && !reloaded {
            reloaded = true;
            out.push_str(if system.reload() {
                "reloaded\n"
            } else {
                "not-reloaded\n"
            });
        }
        if step.current() {
            continue;
        }
        if let Some(now) = &step.now {
            keep(&previous, &step.to, now)?;
        }
        if step.gone {
            fs::remove_file(&step.to).map_err(|err| format!("{}: {err}", step.to.display()))?;
            out.push_str(&format!("removed {}\n", step.to.display()));
            continue;
        }
        write_whole(&step.to, &step.bytes, step.mode)?;
        out.push_str(&format!("installed {}\n", step.to.display()));
        reload |= step.unit;
        // A socket unit that was there with another text: one written for the first time, or again for its mode alone,
        // is nothing to take up.
        if let Some(socket) = step
            .socket
            .filter(|_| step.now.as_deref().is_some_and(|now| now != &step.bytes[..]))
        {
            restart.push(socket);
        }
    }
    if reload && !reloaded {
        out.push_str(if system.reload() {
            "reloaded\n"
        } else {
            "not-reloaded\n"
        });
    }
    for socket in restart {
        out.push_str(&format!(
            "{} {socket}\n",
            if system.restart(socket) {
                "restarted"
            } else {
                "not-restarted"
            }
        ));
    }
    // What was installed, for the next set to be compared with.
    write_whole(&places.helper.join(INSTALLED), &plan.manifest, 0o644)?;
    write_whole(&places.helper.join(format!("{INSTALLED}.sig")), &plan.signature, 0o644)?;
    for path in &plan.unknown {
        out.push_str(&format!("unknown {path}\n"));
    }
    out.push_str("state current\n");
    Ok(out)
}

/// What a file held before it was replaced, kept under its own name in the state folder's `previous/`.
fn keep(previous: &Path, of: &Path, bytes: &[u8]) -> Result<(), String> {
    let Some(name) = of.file_name() else { return Ok(()) };
    fs::create_dir_all(previous).map_err(|err| format!("{}: {err}", previous.display()))?;
    let _ = fs::set_permissions(previous, fs::Permissions::from_mode(0o700));
    write_whole(&previous.join(name), bytes, 0o600)
}

/// Whole or not at all: written beside the file under a name of its own and renamed over it, so nothing ever runs or
/// reads half of it, and a process that started from the old file keeps it.
fn write_whole(to: &Path, bytes: &[u8], mode: u32) -> Result<(), String> {
    let said = |err: std::io::Error| format!("{}: {err}", to.display());
    let (Some(parent), Some(name)) = (to.parent(), to.file_name()) else {
        return Err(format!("{} is not a file's path", to.display()));
    };
    let mut temp_name = std::ffi::OsString::from(".");
    temp_name.push(name);
    temp_name.push(format!(".root-{}", std::process::id()));
    let temp = parent.join(temp_name);
    let _ = fs::remove_file(&temp);
    let written = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.set_permissions(fs::Permissions::from_mode(mode))?;
        file.sync_all()?;
        fs::rename(&temp, to)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&temp);
    }
    written.map_err(said)
}

/// One install at a time: the state folder's lock, held until this one is over.
fn lock(state: &Path) -> Result<File, String> {
    let said = |err: std::io::Error| format!("the helper's lock for what root installs: {err}");
    fs::create_dir_all(state).map_err(said)?;
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(state.join("root.lock"))
        .map_err(said)?;
    let until = Instant::now() + WAITS;
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            return Ok(file);
        }
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() != Some(libc::EWOULDBLOCK) {
            return Err(said(err));
        }
        if Instant::now() >= until {
            return Err("another install of what root installs is still running: ask again".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::tests::{hex, public, sign, test_key};
    use std::cell::RefCell;
    use std::os::unix::fs::symlink;

    /// A systemd that says a version and records what it was asked.
    struct Fake {
        version: Option<u32>,
        asked: RefCell<Vec<String>>,
    }

    impl System for Fake {
        fn version(&self) -> Option<u32> {
            self.version
        }
        fn reload(&self) -> bool {
            self.asked.borrow_mut().push("reload".into());
            true
        }
        fn restart(&self, unit: &str) -> bool {
            self.asked.borrow_mut().push(format!("restart {unit}"));
            true
        }
    }

    const SOCKET: &str = "root/nouride-run.socket.in";
    const SERVICE: &str = "root/nouride-run@.service.in";
    const DAEMON: &str = "root/nouride.service.in";
    const LAUNCHER: &str = "root/nouride.launcher.in";
    const BINARY: &str = "nouride-run";

    /// A machine under a folder of the test's own: the install, root's places, and the key its releases are signed with.
    struct Machine {
        root: PathBuf,
        places: Places,
        system: Fake,
        key: ed25519_compact::KeyPair,
        /// The protocol level of the helper the next set carries.
        level: u32,
    }

    impl Machine {
        fn new(name: &str) -> Machine {
            let root = std::env::temp_dir().join(format!("nr-rootset-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            let places = Places {
                facts: root.join("etc/nouride/install.conf"),
                units: root.join("etc/systemd/system"),
                helper: root.join("usr/local/lib/nouride-run"),
                pkg: root.join("usr/local/lib/nouride-pkg"),
                launcher: root.join("usr/local/bin/nouride"),
                state: root.join("var/lib/nouride-run"),
            };
            for dir in [
                &places.units,
                &places.helper,
                &root.join("usr/local/bin"),
                &root.join("etc/nouride"),
                &root.join("srv/nouride/run"),
            ] {
                fs::create_dir_all(dir).unwrap();
            }
            let dir = root.join("srv/nouride");
            fs::write(
                &places.facts,
                format!(
                    "# root's\nuser=nouride\ngroup=nouride\ndir={}\nserve_args=--workspace /w\n",
                    dir.display()
                ),
            )
            .unwrap();
            Machine {
                root,
                places,
                system: Fake {
                    version: Some(252),
                    asked: RefCell::new(vec![]),
                },
                key: test_key(1),
                level: crate::request::PROTOCOL,
            }
        }

        fn run(&self) -> PathBuf {
            self.root.join("srv/nouride/run")
        }

        /// A release's set put in the install's `run/`, as an update leaves it, signed with `key`.
        fn carry_signed_by(&self, release: &str, files: &[(&str, &str)], key: &ed25519_compact::KeyPair) {
            let _ = fs::remove_dir_all(self.run());
            let mut manifest = format!("nouride-root 1\nrelease {release}\nlevel {}\n", self.level);
            for (path, content) in files {
                let to = self.run().join(path);
                fs::create_dir_all(to.parent().unwrap()).unwrap();
                fs::write(&to, content).unwrap();
                manifest.push_str(&format!("file {} {path}\n", hex(&manifest::digest(content.as_bytes()))));
            }
            fs::write(self.run().join(MANIFEST), &manifest).unwrap();
            fs::write(self.run().join(SIGNATURE), sign(key, manifest.as_bytes())).unwrap();
        }

        fn carry(&self, release: &str, files: &[(&str, &str)]) {
            self.carry_signed_by(release, files, &self.key);
        }

        fn keys(&self) -> [[u8; 32]; 1] {
            [public(&self.key)]
        }

        fn check(&self) -> String {
            check(&self.places, &self.system, &self.keys())
        }

        fn install(&self) -> Result<String, String> {
            install(&self.places, &self.system, &self.keys())
        }

        fn read(&self, path: &Path) -> String {
            fs::read_to_string(path).unwrap_or_else(|_| "(none)".into())
        }

        fn asked(&self) -> Vec<String> {
            self.system.asked.borrow_mut().drain(..).collect()
        }
    }

    impl Drop for Machine {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    /// One release's set: the four core files, in no particular order.
    fn set(binary: &'static str, service: &'static str) -> Vec<(&'static str, &'static str)> {
        vec![
            (BINARY, binary),
            (LAUNCHER, "#!/bin/sh\nbin='@DIR@/nouride'\n"),
            (
                DAEMON,
                "[Service]\nUser=@USER@\n?systemd>=257 ProtectControlGroups=private\n",
            ),
            (SERVICE, service),
            (SOCKET, "[Socket]\nSocketGroup=@GROUP@\n"),
        ]
    }

    const SERVICE_ONE: &str = "[Service]\nExecStart=/h serve @SERVE_ARGS@\n";
    const SERVICE_TWO: &str = "[Service]\nExecStart=/h serve @SERVE_ARGS@\nStateDirectory=nouride-run\n";

    #[test]
    fn everything_behind_is_installed_units_first_then_systemd_reads_them_then_the_binary() {
        let m = Machine::new("order");
        m.carry("0.8.65", &set("helper one", SERVICE_ONE));
        assert!(m.check().contains("\nstate behind\n"), "{}", m.check());
        let said = m.install().unwrap();
        let lines: Vec<&str> = said.lines().collect();
        let at = |needle: &str| {
            lines
                .iter()
                .position(|line| line.ends_with(needle))
                .unwrap_or_else(|| panic!("{needle} not in {said}"))
        };
        for unit in ["nouride-run.socket", "nouride-run@.service", "nouride.service"] {
            assert!(at(&format!("etc/systemd/system/{unit}")) < at("reloaded"), "{said}");
        }
        assert!(at("reloaded") < at("usr/local/bin/nouride"), "{said}");
        assert!(
            at("usr/local/bin/nouride") < at("usr/local/lib/nouride-run/nouride-run"),
            "{said}"
        );
        assert_eq!(lines.last(), Some(&"state current"));
        // A socket unit that was not there before is nothing to take up again.
        assert_eq!(m.asked(), ["reload"]);
        // Written with this machine's values, the binary as it is, each with the mode it runs with.
        assert_eq!(
            m.read(&m.places.units.join("nouride-run.socket")),
            "[Socket]\nSocketGroup=nouride\n"
        );
        assert_eq!(
            m.read(&m.places.units.join("nouride-run@.service")),
            "[Service]\nExecStart=/h serve --workspace /w\n"
        );
        assert_eq!(
            m.read(&m.places.units.join("nouride.service")),
            "[Service]\nUser=nouride\n"
        );
        assert_eq!(
            m.read(&m.places.launcher),
            format!("#!/bin/sh\nbin='{}/nouride'\n", m.root.join("srv/nouride").display())
        );
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "helper one");
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o7777;
        assert_eq!(mode(&m.places.helper.join("nouride-run")), 0o755);
        assert_eq!(mode(&m.places.launcher), 0o755);
        assert_eq!(mode(&m.places.units.join("nouride.service")), 0o644);
        // And then nothing is behind, and asking again does nothing.
        let now = m.check();
        assert!(
            now.starts_with("release carried=0.8.65 installed=0.8.65\nstate current\n"),
            "{now}"
        );
        assert!(!now.contains("\nbehind "), "{now}");
        assert_eq!(
            m.install().unwrap(),
            "release carried=0.8.65 installed=0.8.65\nstate current\n"
        );
        assert_eq!(m.asked(), Vec::<String>::new());
    }

    #[test]
    fn a_later_release_replaces_only_what_changed_and_keeps_what_it_replaced() {
        let m = Machine::new("later");
        m.carry("0.8.65", &set("helper one", SERVICE_ONE));
        m.install().unwrap();
        m.asked();
        m.carry("0.8.66", &set("helper two", SERVICE_TWO));
        let behind = m.check();
        assert!(
            behind.starts_with("release carried=0.8.66 installed=0.8.65\nstate behind\n"),
            "{behind}"
        );
        assert!(behind.contains(&format!(
            "behind {}\n",
            m.places.units.join("nouride-run@.service").display()
        )));
        assert!(behind.contains(&format!(
            "current {}\n",
            m.places.units.join("nouride.service").display()
        )));
        let said = m.install().unwrap();
        let installed: Vec<&str> = said.lines().filter(|line| line.starts_with("installed ")).collect();
        assert_eq!(installed.len(), 2, "{said}");
        assert!(
            installed[0].ends_with("nouride-run@.service") && installed[1].ends_with("nouride-run/nouride-run"),
            "{said}"
        );
        // The service unit is read by each new connection: systemd reads it again, and no socket is taken up again.
        assert_eq!(m.asked(), ["reload"]);
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "helper two");
        assert_eq!(m.read(&m.places.state.join("previous/nouride-run")), "helper one");
        assert_eq!(
            m.read(&m.places.state.join("previous/nouride-run@.service")),
            "[Service]\nExecStart=/h serve --workspace /w\n"
        );
        assert!(m
            .check()
            .starts_with("release carried=0.8.66 installed=0.8.66\nstate current\n"));
    }

    #[test]
    fn a_socket_unit_whose_text_changed_is_taken_up_again_and_only_then() {
        let m = Machine::new("socket");
        m.carry("0.8.65", &set("helper", SERVICE_ONE));
        m.install().unwrap();
        m.asked();
        let mut next = set("helper", SERVICE_ONE);
        next.retain(|(path, _)| *path != SOCKET);
        next.push((SOCKET, "[Socket]\nSocketGroup=@GROUP@\nMaxConnections=64\n"));
        m.carry("0.8.66", &next);
        let said = m.install().unwrap();
        assert!(said.contains("\nrestarted nouride-run.socket\n"), "{said}");
        assert_eq!(m.asked(), ["reload", "restart nouride-run.socket"]);
    }

    #[test]
    fn a_file_changed_after_the_release_signed_it_is_refused_and_nothing_is_installed() {
        let m = Machine::new("tampered");
        m.carry("0.8.65", &set("helper one", SERVICE_ONE));
        m.install().unwrap();
        m.carry("0.8.66", &set("helper two", SERVICE_TWO));
        // The binary, then a unit's template: either is what root would run.
        for (path, planted) in [(BINARY, "a root shell"), (SERVICE, "[Service]\nExecStart=/bin/sh\n")] {
            let kept = fs::read(m.run().join(path)).unwrap();
            fs::write(m.run().join(path), planted).unwrap();
            let checked = m.check();
            assert!(checked.starts_with("state refused\nwhy "), "{checked}");
            assert!(checked.contains("is not the file the release signed"), "{checked}");
            assert!(m.install().unwrap_err().contains("is not the file the release signed"));
            fs::write(m.run().join(path), kept).unwrap();
        }
        // Nothing of the later release was installed on the way: not the units that come before the binary either.
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "helper one");
        assert_eq!(
            m.read(&m.places.units.join("nouride-run@.service")),
            "[Service]\nExecStart=/h serve --workspace /w\n"
        );
        assert!(m.read(&m.places.helper.join(INSTALLED)).contains("release 0.8.65"));
        // A file gone from the set, and a link in its place to a file that holds the right bytes: neither is the file.
        fs::remove_file(m.run().join(BINARY)).unwrap();
        assert!(m.install().unwrap_err().contains("is not the file the release signed"));
        fs::write(m.root.join("elsewhere"), "helper two").unwrap();
        symlink(m.root.join("elsewhere"), m.run().join(BINARY)).unwrap();
        assert!(m.install().unwrap_err().contains("is not the file the release signed"));
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "helper one");
    }

    #[test]
    fn a_set_no_release_key_signed_is_refused_whatever_it_holds() {
        let m = Machine::new("unsigned");
        m.carry("0.8.65", &set("helper one", SERVICE_ONE));
        m.install().unwrap();
        // Signed by another key, every file as its manifest says.
        m.carry_signed_by("0.8.66", &set("a root shell", SERVICE_TWO), &test_key(2));
        assert!(m.check().contains("is not signed by a release key"), "{}", m.check());
        assert!(m.install().unwrap_err().contains("is not signed by a release key"));
        // A signature of ours over another manifest, a manifest edited after it was signed, and no signature at all.
        m.carry("0.8.66", &set("helper two", SERVICE_TWO));
        let manifest = fs::read_to_string(m.run().join(MANIFEST)).unwrap();
        fs::write(
            m.run().join(MANIFEST),
            manifest.replace("release 0.8.66", "release 0.9.0"),
        )
        .unwrap();
        assert!(m.install().unwrap_err().contains("is not signed by a release key"));
        fs::write(m.run().join(MANIFEST), &manifest).unwrap();
        fs::remove_file(m.run().join(SIGNATURE)).unwrap();
        assert!(m.install().unwrap_err().contains("is not signed by a release key"));
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "helper one");
    }

    #[test]
    fn a_set_older_than_what_is_installed_is_never_installed_over_it() {
        let m = Machine::new("older");
        m.carry("0.8.66", &set("helper two", SERVICE_TWO));
        m.install().unwrap();
        // The daemon a rollback put back carries the release before: signed, whole, and older.
        m.carry("0.8.65", &set("helper one", SERVICE_ONE));
        assert_eq!(m.check(), "release carried=0.8.65 installed=0.8.66\nstate newer\n");
        let why = m.install().unwrap_err();
        assert!(
            why.contains("from a later release (0.8.66) than the one this Nouride carries (0.8.65)"),
            "{why}"
        );
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "helper two");
        assert!(m
            .read(&m.places.units.join("nouride-run@.service"))
            .contains("StateDirectory"));
        // A set whose helper serves less than this one does is older whatever release it names.
        let mut lesser = Machine::new("lesser");
        lesser.level = crate::request::PROTOCOL - 1;
        lesser.carry("9.9.9", &set("a helper of a lower level", SERVICE_ONE));
        assert!(lesser.check().ends_with("\nstate newer\n"), "{}", lesser.check());
        assert!(lesser.install().is_err());
        assert_eq!(lesser.read(&lesser.places.helper.join("nouride-run")), "(none)");
        // The same release built again is not older: it is installed.
        m.carry("0.8.66", &set("helper two, built again", SERVICE_TWO));
        assert!(m.check().contains("\nstate behind\n"));
        m.install().unwrap();
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "helper two, built again");
    }

    #[test]
    fn an_install_with_no_signed_set_or_no_values_says_which_and_changes_nothing() {
        let m = Machine::new("none");
        // A build of one's own: no manifest in `run/`.
        assert_eq!(m.check(), "state none\n");
        assert!(m.install().unwrap_err().contains("carries no signed list"));
        // An install from before the values file: only install.sh writes it.
        m.carry("0.8.65", &set("helper one", SERVICE_ONE));
        fs::remove_file(&m.places.facts).unwrap();
        let checked = m.check();
        assert!(
            checked.starts_with("state refused\nwhy this install has no ")
                && checked.contains("run install.sh once as root"),
            "{checked}"
        );
        assert!(m.install().is_err());
        assert_eq!(m.read(&m.places.helper.join("nouride-run")), "(none)");
    }

    #[test]
    fn a_template_that_needs_a_value_this_install_never_recorded_is_refused_by_name() {
        let m = Machine::new("value");
        let mut files = set("helper one", SERVICE_ONE);
        files.retain(|(path, _)| *path != DAEMON);
        files.push((DAEMON, "[Service]\nUser=@USER@\nMemoryHigh=@MEMORY_HIGH@\n"));
        m.carry("0.8.65", &files);
        let why = m.install().unwrap_err();
        assert!(
            why.contains(
                "the template names MEMORY_HIGH, a value this install has not recorded (root/nouride.service.in)"
            ),
            "{why}"
        );
        assert!(why.contains("run install.sh once as root"), "{why}");
        assert_eq!(m.read(&m.places.units.join("nouride-run.socket")), "(none)");
    }

    #[test]
    fn a_unit_is_written_for_the_systemd_this_machine_has_now() {
        let mut m = Machine::new("systemd");
        m.carry("0.8.65", &set("helper", SERVICE_ONE));
        m.install().unwrap();
        assert_eq!(
            m.read(&m.places.units.join("nouride.service")),
            "[Service]\nUser=nouride\n"
        );
        // The system was upgraded since: the same release's unit is behind, and written with what that systemd knows.
        m.system.version = Some(257);
        assert!(m.check().contains(&format!(
            "behind {}\n",
            m.places.units.join("nouride.service").display()
        )));
        m.install().unwrap();
        assert_eq!(
            m.read(&m.places.units.join("nouride.service")),
            "[Service]\nUser=nouride\nProtectControlGroups=private\n"
        );
        assert_eq!(
            systemd_version("systemd 252 (252.30-1~deb12u2)\n+PAM +AUDIT\n"),
            Some(252)
        );
        assert_eq!(systemd_version("systemd 257\n"), Some(257));
        assert_eq!(systemd_version("not systemd"), None);
    }

    #[test]
    fn the_system_packages_half_is_brought_along_only_where_it_was_installed() {
        let m = Machine::new("pkg");
        let mut files = set("helper", SERVICE_ONE);
        files.extend([
            ("root/pkg/nouride-pkg", "#!/bin/sh\n# pkg two\n"),
            ("root/pkg/backends/apt.sh", "# apt two\n"),
            ("root/pkg/systemd/nouride-pkg.socket", "[Socket]\nSocketGroup=@GROUP@\n"),
            (
                "root/pkg/systemd/nouride-pkg@.service",
                "[Service]\nExecStart=/usr/local/lib/nouride-pkg/nouride-pkg --serve\n",
            ),
        ]);
        m.carry("0.8.65", &files);
        // Never asked for (`--allow-packages`): nothing of it is installed by an update either.
        let said = m.install().unwrap();
        assert!(!said.contains("nouride-pkg"), "{said}");
        assert!(!m.places.pkg.exists());
        // Installed by install.sh at an earlier release, with a backend this release no longer carries.
        fs::create_dir_all(m.places.pkg.join("backends")).unwrap();
        fs::write(m.places.pkg.join("nouride-pkg"), "#!/bin/sh\n# pkg one\n").unwrap();
        fs::write(m.places.pkg.join("backends/apt.sh"), "# apt one\n").unwrap();
        fs::write(m.places.pkg.join("backends/yum.sh"), "# yum\n").unwrap();
        fs::write(m.places.pkg.join("backends/README.md"), "notes\n").unwrap();
        fs::write(
            m.places.units.join("nouride-pkg.socket"),
            "[Socket]\nSocketGroup=nouride\n",
        )
        .unwrap();
        m.asked();
        let said = m.install().unwrap();
        assert!(
            said.contains(&format!("installed {}\n", m.places.pkg.join("nouride-pkg").display())),
            "{said}"
        );
        assert!(
            said.contains(&format!("removed {}\n", m.places.pkg.join("backends/yum.sh").display())),
            "{said}"
        );
        assert_eq!(m.read(&m.places.pkg.join("nouride-pkg")), "#!/bin/sh\n# pkg two\n");
        assert_eq!(m.read(&m.places.pkg.join("backends/apt.sh")), "# apt two\n");
        assert!(!m.places.pkg.join("backends/yum.sh").exists() && m.places.pkg.join("backends/README.md").exists());
        assert_eq!(
            fs::metadata(m.places.pkg.join("nouride-pkg"))
                .unwrap()
                .permissions()
                .mode()
                & 0o7777,
            0o755
        );
        // Its socket's text was the same, so nothing was taken up again; its service unit is new, so systemd reads.
        assert_eq!(m.asked(), ["reload"]);
        assert!(m.check().contains("\nstate current\n"));
    }

    #[test]
    fn a_file_a_later_release_lists_and_this_helper_does_not_install_is_said_and_the_rest_done() {
        let m = Machine::new("unknown");
        let mut files = set("helper", SERVICE_ONE);
        files.push(("root/later.timer.in", "[Timer]\n"));
        files.push(("root/pkg/backends/Odd Name.sh", "x"));
        // A name a manifest may not hold is the release's mistake, not a file: refused whole.
        m.carry("0.8.65", &files);
        assert!(m.check().starts_with("state refused\nwhy "), "{}", m.check());
        files.pop();
        m.carry("0.8.65", &files);
        let said = m.install().unwrap();
        assert!(
            said.contains("\nunknown root/later.timer.in\n") && said.ends_with("state current\n"),
            "{said}"
        );
        assert!(m.check().contains("\nunknown root/later.timer.in\n"));
    }

    #[test]
    fn a_file_with_the_right_bytes_and_the_wrong_mode_is_behind() {
        let m = Machine::new("mode");
        m.carry("0.8.65", &set("helper", SERVICE_ONE));
        m.install().unwrap();
        fs::set_permissions(m.places.helper.join("nouride-run"), fs::Permissions::from_mode(0o700)).unwrap();
        assert!(m
            .check()
            .contains(&format!("behind {}\n", m.places.helper.join("nouride-run").display())));
        m.install().unwrap();
        assert_eq!(
            fs::metadata(m.places.helper.join("nouride-run"))
                .unwrap()
                .permissions()
                .mode()
                & 0o7777,
            0o755
        );
    }
}
