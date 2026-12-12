//! A person's folder given to an agent, and taken back: `op: grant`, `op: revoke`, `op: look`, and every grant of a
//! deleted agent's taken back before its user goes (`forget`).
//!
//! The rights are file rights on this machine, so they are given in the machine's own view of its files (PID 1's mount
//! namespace): the helper's unit and the daemon's each make most of it read-only for themselves, and that is a wall for
//! what runs under them, not a fact about the folder. Whether the daemon may write there is asked in the daemon's own
//! view: a folder it sees read-only is opened with a drop-in for its unit (`ReadWritePaths=`) and one restart, which
//! the daemon makes when nothing is running.
//!
//! Every grant is recorded here, root's (`/var/lib/nouride-run/folders`): what was given, and which folders above it
//! got an entry from this helper. Taking one back takes off the agent's entries in that folder, and only the entries
//! above it this helper added and no other grant of the agent still needs. The record and the unit folder are opened
//! before any namespace is entered, and written through those descriptors.

use crate::account::{self, lookup_user};
use crate::folder_rules::{self, holds_everyone, home_of, inside, Rules};
use crate::folder_walk::{self, Change, Kept, Who};
use crate::fsafe::{check, cstr, open_at, open_dir, stat_at};
use crate::request::user_of;
use std::ffi::{CStr, CString, OsStr};
use std::io::{self, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

/// The helper's own state: `StateDirectory=nouride-run` in its unit.
const STATE: &str = "/var/lib/nouride-run";
const RECORD: &[u8] = b"folders";
/// Where a folder is opened for the daemon: a drop-in of its unit, written whole from the record.
const UNITS: &str = "/etc/systemd/system";
const DROP_IN_DIR: &[u8] = b"nouride.service.d";
const DROP_IN: &[u8] = b"60-folders.conf";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    Read,
    Write,
}

impl Access {
    pub fn parse(text: &[u8]) -> Option<Access> {
        match text {
            b"r" => Some(Access::Read),
            b"rw" => Some(Access::Write),
            _ => None,
        }
    }

    fn word(self) -> &'static str {
        match self {
            Access::Read => "r",
            Access::Write => "rw",
        }
    }
}

/// A folder given: to whom, how, and whether it is in the daemon's drop-in.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Given {
    agent: String,
    access: Access,
    opened: bool,
    path: PathBuf,
}

/// A folder above one given, where this helper added the agent's `--x`.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Passed {
    agent: String,
    path: PathBuf,
}

#[derive(Default, Debug, PartialEq, Eq)]
struct Record {
    given: Vec<Given>,
    passed: Vec<Passed>,
}

impl Record {
    /// `given\t<agent>\t<r|rw>\t<open|->\t<path>` and `passed\t<agent>\t<path>`, a line each; anything else is an error,
    /// not a line dropped: a grant forgotten is one never taken back.
    fn parse(text: &str) -> Result<Record, String> {
        let mut record = Record::default();
        for line in text.lines().filter(|line| !line.is_empty()) {
            let fields: Vec<&str> = line.split('\t').collect();
            match fields.as_slice() {
                ["given", agent, access, opened, path] => record.given.push(Given {
                    agent: agent.to_string(),
                    access: Access::parse(access.as_bytes()).ok_or("the helper's record of folders is damaged")?,
                    opened: *opened == "open",
                    path: PathBuf::from(path),
                }),
                ["passed", agent, path] => record.passed.push(Passed {
                    agent: agent.to_string(),
                    path: PathBuf::from(path),
                }),
                _ => return Err(format!("the helper's record of folders is damaged ({STATE}/folders)")),
            }
        }
        Ok(record)
    }

    fn render(&self) -> String {
        let mut out = String::new();
        for given in &self.given {
            let opened = if given.opened { "open" } else { "-" };
            out.push_str(&format!(
                "given\t{}\t{}\t{opened}\t{}\n",
                given.agent,
                given.access.word(),
                given.path.display()
            ));
        }
        for passed in &self.passed {
            out.push_str(&format!("passed\t{}\t{}\n", passed.agent, passed.path.display()));
        }
        out
    }

    /// The drop-in that opens each folder the record says, or None when there is none to open.
    fn drop_in(&self) -> Option<String> {
        let opened: Vec<&Given> = self.given.iter().filter(|given| given.opened).collect();
        if opened.is_empty() {
            return None;
        }
        let mut out = String::from(
            "# Written by nouride-run: folders outside the install that agents were given to write, opened for\n\
             # Nouride's service. Rewritten whole from the helper's record each time one is given or taken back\n\
             # (`nouride agent folder add|rm`); a change here is undone by the next.\n[Service]\n",
        );
        for given in opened {
            out.push_str(&format!("ReadWritePaths=-{}\n", given.path.display()));
        }
        Some(out)
    }
}

/// The record's name for Nouride's own user, in a `passed` line: no agent's id can be it.
const SERVICE: &str = "-";

/// Where the helper works, opened before any namespace is entered: its state, the unit folder, and the two views.
pub struct Place {
    /// Nouride's own user and its groups, read in beside each agent (`folder_walk`); None where it is root.
    service: Option<(u32, Vec<u32>)>,
    /// `.nouride`, which no agent is given.
    nouride: PathBuf,
    workspace: PathBuf,
    state: OwnedFd,
    /// `/etc/systemd/system`, where the helper is a service; a daemon that is root has nothing read-only to open.
    units: Option<OwnedFd>,
    /// The machine's own view (PID 1's).
    host: Option<OwnedFd>,
    /// The daemon's view, where it is not this process's.
    daemon: Option<OwnedFd>,
}

fn ns_of(path: &str) -> Option<OwnedFd> {
    let (Ok(them), Ok(us)) = (std::fs::metadata(path), std::fs::metadata("/proc/self/ns/mnt")) else {
        return None;
    };
    use std::os::unix::fs::MetadataExt;
    if (them.dev(), them.ino()) == (us.dev(), us.ino()) {
        return None;
    }
    std::fs::File::open(path).ok().map(OwnedFd::from)
}

fn enter(ns: &Option<OwnedFd>) -> Result<(), String> {
    if let Some(fd) = ns {
        check(unsafe { libc::setns(fd.as_raw_fd(), libc::CLONE_NEWNS) })
            .map_err(|err| format!("could not see the files as they are: {err}"))?;
    }
    Ok(())
}

impl Place {
    /// `daemon_pid`: the client's, whose view is the daemon's; None for a daemon that is root, which is this process.
    pub fn open(workspace: &Path, service_user: &str, daemon_pid: Option<libc::pid_t>) -> Result<Place, String> {
        let service = lookup_user(service_user)
            .filter(|user| user.uid != 0)
            .map(|user| (user.uid, account::groups_of(service_user, user.gid)));
        let state = match open_dir(Path::new(STATE)) {
            Ok(fd) => fd,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let c = cstr(STATE.as_bytes()).map_err(|e| e.to_string())?;
                check(unsafe { libc::mkdir(c.as_ptr(), 0o700) }).map_err(|err| {
                    format!("the helper has nowhere to keep what it gave ({STATE}: {err}): run install.sh again")
                })?;
                open_dir(Path::new(STATE)).map_err(|err| format!("{STATE}: {err}"))?
            }
            Err(err) => return Err(format!("{STATE}: {err}")),
        };
        let units = if daemon_pid.is_some() {
            open_dir(Path::new(UNITS)).ok()
        } else {
            None
        };
        let nouride = workspace.parent().unwrap_or(workspace).to_path_buf();
        Ok(Place {
            service,
            nouride,
            workspace: workspace.to_path_buf(),
            state,
            units,
            // Held even where it is this process's own: the daemon's is entered first, and this one again after.
            host: std::fs::File::open("/proc/1/ns/mnt")
                .or_else(|_| std::fs::File::open("/proc/self/ns/mnt"))
                .ok()
                .map(OwnedFd::from),
            daemon: daemon_pid.and_then(|pid| ns_of(&format!("/proc/{pid}/ns/mnt"))),
        })
    }

    fn lock(&self) -> Result<OwnedFd, String> {
        let fd = open_in(self.state.as_raw_fd(), b"folders.lock", libc::O_RDWR | libc::O_CREAT)
            .map_err(|err| format!("the helper's lock: {err}"))?;
        check(unsafe { libc::flock(fd.as_raw_fd(), libc::LOCK_EX) })
            .map_err(|err| format!("the helper's lock: {err}"))?;
        Ok(fd)
    }

    fn record(&self) -> Result<Record, String> {
        match open_in(self.state.as_raw_fd(), RECORD, libc::O_RDONLY) {
            Ok(fd) => {
                let mut text = String::new();
                std::fs::File::from(fd)
                    .read_to_string(&mut text)
                    .map_err(|err| format!("the helper's record: {err}"))?;
                Record::parse(&text)
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(Record::default()),
            Err(err) => Err(format!("the helper's record: {err}")),
        }
    }

    fn keep(&self, record: &Record) -> Result<(), String> {
        replace_in(self.state.as_raw_fd(), RECORD, record.render().as_bytes(), 0o600)
            .map_err(|err| format!("the helper's record: {err}"))
    }

    /// The daemon's drop-in written as the record says, and systemd told: what opens takes effect at its next start.
    fn open_for_daemon(&self, record: &Record) -> Result<(), String> {
        let Some(units) = &self.units else { return Ok(()) };
        let dir = match open_at(units.as_raw_fd(), DROP_IN_DIR) {
            Ok(dir) => dir,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let c = cstr(DROP_IN_DIR).map_err(|e| e.to_string())?;
                check(unsafe { libc::mkdirat(units.as_raw_fd(), c.as_ptr(), 0o755) })
                    .map_err(|err| format!("{UNITS}/nouride.service.d: {err}"))?;
                open_at(units.as_raw_fd(), DROP_IN_DIR).map_err(|err| format!("{UNITS}/nouride.service.d: {err}"))?
            }
            Err(err) => return Err(format!("{UNITS}/nouride.service.d: {err}")),
        };
        match record.drop_in() {
            Some(text) => replace_in(dir.as_raw_fd(), DROP_IN, text.as_bytes(), 0o644)
                .map_err(|err| format!("the drop-in: {err}"))?,
            None => {
                let c = cstr(DROP_IN).map_err(|e| e.to_string())?;
                if let Err(err) = check(unsafe { libc::unlinkat(dir.as_raw_fd(), c.as_ptr(), 0) }) {
                    if err.kind() != io::ErrorKind::NotFound {
                        return Err(format!("the drop-in: {err}"));
                    }
                }
            }
        }
        account::run("systemctl", &["daemon-reload"]).map_err(|err| format!("systemd did not take the drop-in: {err}"))
    }
}

/// A file in a directory, by name, no link followed.
fn open_in(dir: RawFd, name: &[u8], flags: libc::c_int) -> io::Result<OwnedFd> {
    let c = cstr(name)?;
    let fd = unsafe { libc::openat(dir, c.as_ptr(), flags | libc::O_NOFOLLOW | libc::O_CLOEXEC, 0o600) };
    Ok(unsafe { OwnedFd::from_raw_fd(check(fd)?) })
}

/// `name` in `dir` replaced whole: written beside it, synced, renamed over it.
fn replace_in(dir: RawFd, name: &[u8], bytes: &[u8], mode: libc::mode_t) -> io::Result<()> {
    let temp = [name, b".new"].concat();
    let c_temp = cstr(&temp)?;
    unsafe { libc::unlinkat(dir, c_temp.as_ptr(), 0) };
    let fd = unsafe {
        libc::openat(
            dir,
            c_temp.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            mode,
        )
    };
    let mut file = std::fs::File::from(unsafe { OwnedFd::from_raw_fd(check(fd)?) });
    check(unsafe { libc::fchmod(file.as_raw_fd(), mode) })?;
    file.write_all(bytes)?;
    file.sync_all()?;
    let c_name = cstr(name)?;
    check(unsafe { libc::renameat(dir, c_temp.as_ptr(), dir, c_name.as_ptr()) }).map(|_| ())
}

/// Where a path really is, every link followed; an error a person reads.
fn resolve(path: &Path) -> Result<PathBuf, String> {
    let c = CString::new(path.as_os_str().as_bytes()).map_err(|_| "a NUL in a path".to_string())?;
    let real = unsafe { libc::realpath(c.as_ptr(), std::ptr::null_mut()) };
    if real.is_null() {
        let err = io::Error::last_os_error();
        return Err(match err.kind() {
            io::ErrorKind::NotFound => format!("There is no folder at {}.", path.display()),
            _ => format!("{} could not be read: {err}.", path.display()),
        });
    }
    let resolved = PathBuf::from(OsStr::from_bytes(unsafe { CStr::from_ptr(real) }.to_bytes()));
    unsafe { libc::free(real.cast()) };
    Ok(resolved)
}

/// A folder opened with no link followed, or why not in a sentence.
fn open_folder(path: &Path) -> Result<OwnedFd, String> {
    open_dir(path).map_err(|err| match err.raw_os_error() {
        Some(libc::ENOTDIR) => format!("{} is a file: name the folder it is in.", path.display()),
        _ => format!("{}: {err}", path.display()),
    })
}

fn read_only(fd: RawFd) -> bool {
    let mut vfs: libc::statvfs = unsafe { std::mem::zeroed() };
    check(unsafe { libc::fstatvfs(fd, &mut vfs) }).is_ok_and(|_| vfs.f_flag & libc::ST_RDONLY != 0)
}

fn stat_fd(fd: RawFd) -> Result<libc::stat, String> {
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    check(unsafe { libc::fstat(fd, &mut st) }).map_err(|err| err.to_string())?;
    Ok(st)
}

/// Every account's name, uid and home, read as root.
fn homes() -> Vec<(String, u32, PathBuf)> {
    let mut found = Vec::new();
    unsafe {
        libc::setpwent();
        loop {
            let entry = libc::getpwent();
            if entry.is_null() {
                break;
            }
            let name = CStr::from_ptr((*entry).pw_name).to_string_lossy().into_owned();
            let dir = PathBuf::from(OsStr::from_bytes(CStr::from_ptr((*entry).pw_dir).to_bytes()));
            found.push((name, (*entry).pw_uid, dir));
        }
        libc::endpwent();
    }
    found
}

/// The agent's own folders, which it has already.
fn own_of(workspace: &Path, agent: &str) -> Vec<PathBuf> {
    vec![workspace.join("shared"), workspace.join("private").join(agent)]
}

/// The folders above `path`, nearest first, `/` last.
fn above(path: &Path) -> Vec<PathBuf> {
    path.ancestors().skip(1).map(Path::to_path_buf).collect()
}

/// A path given whole: absolute, with no `.` or `..` to be read against wherever the helper stands.
fn plain(path: &Path) -> Result<(), String> {
    let text = path.as_os_str().as_bytes();
    // By its bytes: `components()` reads a `.` in the middle as nothing, and the path it names is another.
    let ok = path.is_absolute() && text.split(|b| *b == b'/').all(|part| part != b"." && part != b"..");
    if !ok || text.contains(&b'\t') || text.contains(&b'\n') {
        return Err(format!(
            "{} is not a folder's full path (from /, with no . or .., no tab or line break).",
            path.display()
        ));
    }
    Ok(())
}

/// The agent's user, made where it is not yet: a folder can be given before its first command.
fn agent_user(place: &Place, agent: &str) -> Result<(account::User, Vec<u32>), String> {
    let user = account::ensure_user(agent, &place.workspace.join("private").join(agent))?;
    let gids = account::groups_of(&user_of(agent), user.gid);
    Ok((user, gids))
}

/// Give `access` to `given` for the agent. Prints `given changed=<n> left=<n>`, or `opens …` where the daemon must
/// restart once to write there; each grant of the agent's that this one now holds, as `replaced=<path>`.
pub fn grant(place: &Place, agent: &str, given: &Path, access: Access) -> Result<String, String> {
    plain(given)?;
    enter(&place.daemon)?;
    let seen = resolve(given)?;
    let for_daemon = open_folder(&seen)?;
    let daemon_read_only = read_only(for_daemon.as_raw_fd());
    drop(for_daemon);
    enter(&place.host)?;
    let path = resolve(given)?;
    if path != seen {
        return Err(format!(
            "{} is {} on this machine and {} where Nouride runs.",
            given.display(),
            path.display(),
            seen.display()
        ));
    }
    plain(&path)?;
    let homes = homes();
    let own = own_of(&place.workspace, agent);
    let rules = Rules {
        homes: &homes,
        nouride: &place.nouride,
        own: &own,
    };
    if let Some(why) = folder_rules::refused(&path, &rules) {
        return Err(why);
    }
    let top = open_folder(&path)?;
    if !crate::acl::kept_on(top.as_raw_fd()) {
        return Err(format!(
            "The filesystem at {} keeps no ACLs, so the agent cannot be let in without changing who owns the files there.",
            path.display()
        ));
    }
    let _lock = place.lock()?;
    let mut record = place.record()?;
    let mine = |given: &&Given| given.agent == agent;
    if let Some(holder) = record
        .given
        .iter()
        .filter(mine)
        .find(|held| held.path != path && inside(&path, &held.path))
    {
        return Err(format!(
            "The agent already has {}, which holds {}.",
            holder.path.display(),
            path.display()
        ));
    }
    let inner: Vec<Given> = record
        .given
        .iter()
        .filter(mine)
        .filter(|held| held.path != path && inside(&held.path, &path))
        .cloned()
        .collect();
    if let Some(wider) = inner
        .iter()
        .find(|held| held.access == Access::Write && access == Access::Read)
    {
        return Err(format!(
            "The agent can write {}, inside {}: take that one away first, or give {} read and write.",
            wider.path.display(),
            path.display(),
            path.display()
        ));
    }
    let before = record
        .given
        .iter()
        .find(|held| held.agent == agent && held.path == path)
        .cloned();
    let was_opened = before.as_ref().is_some_and(|held| held.opened);
    let opens = access == Access::Write && daemon_read_only && !was_opened;
    if opens {
        if place.units.is_none() || read_only(top.as_raw_fd()) {
            return Err(format!("{} is on a read-only filesystem.", path.display()));
        }
        if !folder_rules::unit_safe(&path) {
            return Err(format!(
                "{} cannot be opened for writing where Nouride runs: its name holds a space, a quote, % or \\. Read only works, or name a folder without one.",
                path.display()
            ));
        }
    }
    let (user, gids) = agent_user(place, agent)?;
    let st = stat_fd(top.as_raw_fd())?;
    // The agent passes each folder above, and Nouride's own user too: its file tools read there as it.
    let mut passing = vec![(agent.to_string(), user.uid, gids)];
    if let Some((uid, gids)) = &place.service {
        passing.push((SERVICE.to_string(), *uid, gids.clone()));
    }
    for folder in above(&path) {
        let fd = open_dir(&folder).map_err(|err| format!("{}: {err}", folder.display()))?;
        let folder_st = stat_fd(fd.as_raw_fd())?;
        for (key, uid, gids) in &passing {
            let added = folder_walk::pass(fd.as_raw_fd(), &folder_st, *uid, gids).map_err(|err| {
                format!(
                    "The agent cannot pass {}, and its rights there could not be changed: {err}.",
                    folder.display()
                )
            })?;
            let known = record
                .passed
                .iter()
                .any(|passed| &passed.agent == key && passed.path == folder);
            if added && !known {
                record.passed.push(Passed {
                    agent: key.clone(),
                    path: folder.clone(),
                });
            }
        }
    }
    let who = Who {
        agent: user.uid,
        service: place.service.as_ref().map(|(uid, _)| *uid),
        owner: st.st_uid,
        owner_gid: st.st_gid,
    };
    let counts = folder_walk::walk(
        &top,
        &path,
        who,
        &Change::Give {
            write: access == Access::Write,
        },
    );
    let gone: Vec<PathBuf> = inner.iter().map(|held| held.path.clone()).collect();
    record
        .given
        .retain(|held| !(held.agent == agent && (held.path == path || gone.contains(&held.path))));
    // An entry above an inner grant, inside this folder, is this folder's own rights now.
    record
        .passed
        .retain(|passed| !(passed.agent == agent && passed.path != path && inside(&passed.path, &path)));
    let opened = access == Access::Write && (opens || was_opened || inner.iter().any(|held| held.opened));
    record.given.push(Given {
        agent: agent.to_string(),
        access,
        opened,
        path: path.clone(),
    });
    place.keep(&record)?;
    if opened != was_opened || inner.iter().any(|held| held.opened) {
        place.open_for_daemon(&record)?;
    }
    let mut said = format!(
        "{} changed={} left={}\nfolder={}\n",
        if opens { "opens" } else { "given" },
        counts.changed,
        counts.left,
        path.display()
    );
    for replaced in gone {
        said.push_str(&format!("replaced={}\n", replaced.display()));
    }
    Ok(said)
}

/// The grant of `given` taken back from the agent. Prints `revoked changed=<n> left=<n>`, or `absent` where this helper
/// gave the agent nothing there.
pub fn revoke(place: &Place, agent: &str, given: &Path) -> Result<String, String> {
    plain(given)?;
    enter(&place.host)?;
    let _lock = place.lock()?;
    let mut record = place.record()?;
    let real = resolve(given).ok();
    let Some(found) = record
        .given
        .iter()
        .find(|held| held.agent == agent && (held.path == given || Some(&held.path) == real.as_ref()))
        .cloned()
    else {
        return Ok("absent\n".into());
    };
    let counts = take_back(&mut record, &found, place.service.as_ref().map(|(uid, _)| *uid), false)?;
    place.keep(&record)?;
    if found.opened {
        place.open_for_daemon(&record)?;
    }
    Ok(format!("revoked changed={} left={}\n", counts.changed, counts.left))
}

/// One grant taken off the files and out of the record, with the entries above it no other grant needs: the agent's
/// where no other grant of its own is below them, Nouride's own user's where no grant of anyone's is.
fn take_back(
    record: &mut Record,
    found: &Given,
    service: Option<u32>,
    hand_over: bool,
) -> Result<folder_walk::Counts, String> {
    record.given.retain(|held| held != found);
    let user = lookup_user(&user_of(&found.agent)).filter(|user| user.gecos == account::marker(&found.agent));
    let mut counts = folder_walk::Counts::default();
    // Its user gone, every entry named a number nobody holds: there is nothing of the agent's to take off.
    // A folder that is not there any more, or not where it was, holds nothing of the agent's to take off either.
    if let (Some(user), Ok(top)) = (&user, open_dir(&found.path)) {
        let st = stat_fd(top.as_raw_fd())?;
        let writing: Vec<PathBuf> = record
            .given
            .iter()
            .filter(|held| held.access == Access::Write)
            .map(|held| held.path.clone())
            .collect();
        let any: Vec<PathBuf> = record.given.iter().map(|held| held.path.clone()).collect();
        // Nouride's own user passes through toward another grant below too, not only reads inside one.
        let kept = |at: &Path| Kept {
            owner: writing.iter().any(|other| inside(at, other)),
            service: any.iter().any(|other| inside(at, other) || inside(other, at)),
        };
        let who = Who {
            agent: user.uid,
            service,
            owner: st.st_uid,
            owner_gid: st.st_gid,
        };
        counts = folder_walk::walk(&top, &found.path, who, &Change::Take { kept: &kept, hand_over });
    }
    let mut left = Vec::new();
    for passed in std::mem::take(&mut record.passed) {
        let theirs = passed.agent == found.agent || passed.agent == SERVICE;
        // Needed by a grant below it, or one that holds it and gave it the same entry.
        let needs = |held: &Given| {
            (inside(&held.path, &passed.path) || inside(&passed.path, &held.path))
                && (passed.agent == SERVICE || held.agent == found.agent)
        };
        let needed = record.given.iter().any(needs);
        if !theirs || !inside(&found.path, &passed.path) || needed {
            left.push(passed);
            continue;
        }
        let uid = if passed.agent == SERVICE {
            service
        } else {
            user.as_ref().map(|user| user.uid)
        };
        if let (Some(uid), Ok(fd)) = (uid, open_dir(&passed.path)) {
            let st = stat_fd(fd.as_raw_fd())?;
            folder_walk::unpass(fd.as_raw_fd(), &st, uid).map_err(|err| format!("{}: {err}", passed.path.display()))?;
        }
    }
    record.passed = left;
    Ok(counts)
}

/// Every grant of a deleted agent's taken back, and what it made in those folders handed to each folder's owner: before
/// its user goes, so a number given out again finds no entry and no file waiting for it. Prints how many grants.
pub fn forget(place: &Place, agent: &str) -> Result<usize, String> {
    enter(&place.host)?;
    let _lock = place.lock()?;
    let mut record = place.record()?;
    let theirs: Vec<Given> = record
        .given
        .iter()
        .filter(|held| held.agent == agent)
        .cloned()
        .collect();
    let opened = theirs.iter().any(|held| held.opened);
    for found in &theirs {
        take_back(&mut record, found, place.service.as_ref().map(|(uid, _)| *uid), true)?;
    }
    record.passed.retain(|passed| passed.agent != agent);
    place.keep(&record)?;
    if opened {
        place.open_for_daemon(&record)?;
    }
    Ok(theirs.len())
}

/// The folder to ask for, for a path the agent was refused at: the repository it is in (never looked for above a home
/// or a folder that holds everyone's), else the nearest folder there; or the grant of the agent's that holds it, to be
/// asked again with more. Prints `folder=<path>` and `has=<r|rw|->`; a refusal where it is no folder to give.
pub fn look(place: &Place, agent: &str, given: &Path) -> Result<String, String> {
    plain(given)?;
    enter(&place.host)?;
    let mut at = given.to_path_buf();
    let mut found = resolve(&at);
    while found.is_err() && at.pop() {
        found = resolve(&at);
    }
    let mut at = found?;
    if open_dir(&at).is_err() {
        at.pop();
    }
    let homes = homes();
    let own = own_of(&place.workspace, agent);
    let rules = Rules {
        homes: &homes,
        nouride: &place.nouride,
        own: &own,
    };
    let mut folder = at.clone();
    for probe in at.ancestors() {
        if holds_everyone(probe) || home_of(probe, &rules).is_some() {
            break;
        }
        let has_git = open_dir(probe).is_ok_and(|dir| stat_at(dir.as_raw_fd(), b".git").is_ok());
        if has_git {
            folder = probe.to_path_buf();
            break;
        }
    }
    let record = place.record()?;
    let held = record
        .given
        .iter()
        .find(|held| held.agent == agent && inside(&folder, &held.path));
    if let Some(held) = held {
        return Ok(format!("folder={}\nhas={}\n", held.path.display(), held.access.word()));
    }
    if let Some(why) = folder_rules::refused(&folder, &rules) {
        return Err(why);
    }
    Ok(format!("folder={}\nhas=-\n", folder.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_record_reads_back_as_written_and_a_damaged_one_is_an_error() {
        let record = Record {
            given: vec![
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: false,
                    path: "/home/tester/projects".into(),
                },
                Given {
                    agent: "nix".into(),
                    access: Access::Read,
                    opened: false,
                    path: "/home/tester/photos 2026".into(),
                },
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: true,
                    path: "/srv/data".into(),
                },
            ],
            passed: vec![Passed {
                agent: "nouva".into(),
                path: "/home/tester".into(),
            }],
        };
        assert_eq!(Record::parse(&record.render()).unwrap(), record);
        assert!(Record::parse("given\tnouva\twx\t-\t/x\n").is_err());
        assert!(Record::parse("something else\n").is_err());
        assert_eq!(Record::parse("").unwrap(), Record::default());
    }

    #[test]
    fn the_drop_in_opens_what_was_opened_and_goes_with_the_last() {
        let mut record = Record {
            given: vec![
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: true,
                    path: "/srv/data".into(),
                },
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: false,
                    path: "/home/tester/projects".into(),
                },
            ],
            passed: vec![],
        };
        let text = record.drop_in().unwrap();
        assert!(text.contains("[Service]\nReadWritePaths=-/srv/data\n"));
        assert!(!text.contains("/home/tester"));
        record.given.remove(0);
        assert_eq!(record.drop_in(), None);
    }

    #[test]
    fn a_path_is_taken_whole_or_not_at_all() {
        assert!(plain(Path::new("/home/tester/projects")).is_ok());
        for bad in [
            "relative/dir",
            "/home/tester/../root",
            "/home/./tester",
            "/a\tb",
            "/a\nb",
        ] {
            assert!(plain(Path::new(bad)).is_err(), "{bad:?}");
        }
        assert_eq!(
            above(Path::new("/home/tester/projects")),
            vec![
                PathBuf::from("/home/tester"),
                PathBuf::from("/home"),
                PathBuf::from("/")
            ]
        );
    }
}
