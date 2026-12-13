//! A person's folder given to an agent, and taken back: `op: grant`, `op: revoke`, `op: look`, `op: list`, and every
//! grant of a deleted agent's taken back before its user goes (`forget`).
//!
//! The rights are file rights on this machine, so they are given in the machine's own view of its files (PID 1's mount
//! namespace): the helper's unit and the daemon's each make most of it read-only for themselves, and that is a wall for
//! what runs under them, not a fact about the folder. Whether the daemon may write there is asked in the daemon's own
//! view: a folder it sees read-only is opened with a drop-in for its unit (`ReadWritePaths=`) and one restart, which
//! the daemon makes when nothing is running.
//!
//! Only a person's folder is given: never root's, the system's, Nouride's own user's or an agent's. The daemon's user
//! reaches this socket, and a folder of root's given as root would have been a way from it to root. A folder above one
//! given is passed through only where it is the same person's.
//!
//! Every grant is recorded before a file is touched (`folder_record.rs`), so one cut off part way is one `revoke` takes
//! back. Taking one back takes off the agent's entries in that folder, hands what it made there to the folder's owner,
//! and puts the folders above it back as they were where no other grant needs them. The record and the unit folder are
//! opened before any namespace is entered, and written through those descriptors.

use crate::account::{self, lookup_user};
use crate::folder_ident::{self, Ident};
use crate::folder_record::{Access, Given, Passed, Record, Skipped, STATE};
use crate::folder_rules::{self, holds_everyone, home_of, inside, Defs, Owner, Rules};
use crate::folder_walk::{self, Change, Counts, Kept, Who};
use crate::fsafe::{check, cstr, open_at, open_dir, stat_at};
use crate::request::user_of;
use std::ffi::{CStr, CString, OsStr};
use std::io::{self, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const RECORD: &[u8] = b"folders";
/// Where a folder is opened for the daemon: a drop-in of its unit, written whole from the record.
const UNITS: &str = "/etc/systemd/system";
const DROP_IN_DIR: &[u8] = b"nouride.service.d";
const DROP_IN: &[u8] = b"60-folders.conf";
/// The record's name for Nouride's own user, in a `passed` line: no agent's id can be it.
const SERVICE: &str = "-";

/// Where the helper works, opened before any namespace is entered: its state, the unit folder, and the two views.
pub struct Place {
    /// Nouride's own user and its groups, read in beside each agent (`folder_walk`); None where it is root.
    service: Option<(u32, Vec<u32>)>,
    /// `.nouride`, which no agent is given.
    nouride: PathBuf,
    workspace: PathBuf,
    defs: Defs,
    state: OwnedFd,
    /// `/etc/systemd/system`, where the helper is a service; a daemon that is root has nothing read-only to open.
    units: Option<OwnedFd>,
    /// The machine's own view (PID 1's): every decision is made in it, or none is.
    host: OwnedFd,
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

fn enter(ns: &OwnedFd) -> Result<(), String> {
    check(unsafe { libc::setns(ns.as_raw_fd(), libc::CLONE_NEWNS) })
        .map(|_| ())
        .map_err(|err| format!("could not see the files as they are: {err}"))
}

impl Place {
    /// `daemon_pid`: the client's, whose view is the daemon's; None for a daemon that is root, which is this process.
    pub fn open(workspace: &Path, service_user: &str, daemon_pid: Option<libc::pid_t>) -> Result<Place, String> {
        // Opened first: what it is held by is what the decisions are made in, and without it none are made.
        let host = std::fs::File::open("/proc/1/ns/mnt")
            .map(OwnedFd::from)
            .map_err(|err| format!("the helper cannot see the machine's own view of its files: {err}"))?;
        let daemon = daemon_pid.and_then(|pid| ns_of(&format!("/proc/{pid}/ns/mnt")));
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
        let defs = folder_rules::login_defs(&std::fs::read_to_string("/etc/login.defs").unwrap_or_default());
        Ok(Place {
            service,
            nouride: workspace.parent().unwrap_or(workspace).to_path_buf(),
            workspace: workspace.to_path_buf(),
            defs,
            state,
            units,
            host,
            daemon,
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
        replace_in(self.state.as_raw_fd(), RECORD, record.render()?.as_bytes(), 0o600)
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
        match record.drop_in()? {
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

    fn service_uid(&self) -> Option<u32> {
        self.service.as_ref().map(|(uid, _)| *uid)
    }

    fn who(&self, agent: u32, st: &libc::stat) -> Who {
        Who {
            agent,
            service: self.service_uid(),
            owner: st.st_uid,
            owner_gid: st.st_gid,
            umask: self.defs.umask,
        }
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

/// Every account's name, uid, home and comment, read as root.
fn accounts() -> Vec<(String, u32, PathBuf, String)> {
    let mut found = Vec::new();
    unsafe {
        libc::setpwent();
        loop {
            let entry = libc::getpwent();
            if entry.is_null() {
                break;
            }
            let text = |p: *const libc::c_char| {
                if p.is_null() {
                    String::new()
                } else {
                    CStr::from_ptr(p).to_string_lossy().into_owned()
                }
            };
            let written = PathBuf::from(OsStr::from_bytes(CStr::from_ptr((*entry).pw_dir).to_bytes()));
            // Where the home really is, as a path given is resolved before it is compared: with /home a link to
            // another disk, `/home/peb/.config` resolved past the home the user database names, and was given.
            let dir = std::fs::canonicalize(&written).unwrap_or(written);
            found.push((text((*entry).pw_name), (*entry).pw_uid, dir, text((*entry).pw_gecos)));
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

/// A path given whole and as plain text: absolute, no `.` or `..` to be read against wherever the helper stands, and
/// UTF-8 with no control character, so the record keeps it as it is and the folder found again is the one given.
fn plain(path: &Path) -> Result<(), String> {
    let text = path.as_os_str().as_bytes();
    // By its bytes: `components()` reads a `.` in the middle as nothing, and the path it names is another.
    let whole = path.is_absolute() && text.split(|b| *b == b'/').all(|part| part != b"." && part != b"..");
    let printable = path.to_str().is_some() && !text.iter().any(|b| *b < 0x20 || *b == 0x7f);
    if !whole || !printable {
        return Err(format!(
            "{} is not a folder's full path in plain text (from /, with no . or .., and no control character).",
            path.display()
        ));
    }
    Ok(())
}

/// Whether a folder's path, found where it went, may be written into the record as its place now: plain text, and one a
/// unit holds as it is where the folder is opened by the drop-in. A folder moved under a name with a line break in it
/// would otherwise put a line of an agent's choosing into root's record and into Nouride's own unit. Where it may not,
/// the record keeps the path it was given at: a folder is found again by what it is, never by its path.
fn recordable(path: &Path, opened: bool) -> bool {
    plain(path).is_ok() && (!opened || folder_rules::unit_safe(path))
}

/// The agent's user, made where it is not yet: a folder can be given before its first command.
fn agent_user(place: &Place, agent: &str) -> Result<(account::User, Vec<u32>), String> {
    let user = account::ensure_user(agent, &place.workspace.join("private").join(agent))?;
    let gids = account::groups_of(&user_of(agent), user.gid);
    Ok((user, gids))
}

/// The refusals of `folder_rules.rs`, read against this machine's accounts, and its owner's.
fn refusal_of(place: &Place, agent: &str, path: &Path, st: Option<&libc::stat>) -> Option<String> {
    let accounts = accounts();
    let homes: Vec<(String, u32, PathBuf)> = accounts.iter().map(|(n, u, h, _)| (n.clone(), *u, h.clone())).collect();
    let own = own_of(&place.workspace, agent);
    let rules = Rules {
        defs: place.defs,
        homes: &homes,
        nouride: &place.nouride,
        own: &own,
    };
    if let Some(why) = folder_rules::refused(path, &rules) {
        return Some(why);
    }
    let st = st?;
    let (name, gecos) = accounts
        .iter()
        .find(|(_, uid, _, _)| *uid == st.st_uid)
        .map_or((st.st_uid.to_string(), String::new()), |(n, _, _, g)| {
            (n.clone(), g.clone())
        });
    folder_rules::owner_refused(
        path,
        &Owner {
            uid: st.st_uid,
            name: &name,
            gecos: &gecos,
        },
        place.service_uid(),
        place.defs,
    )
}

/// A folder above one given that a user needs to pass: whose entry (an agent's id or `-`), its uid, what its entry
/// there is now, and the folder.
type Pass = (String, u32, Option<u16>, PathBuf);

/// The folders above `path` that keep the agent or Nouride's own user out, each with whose entry it needs and what that
/// entry is now; refused where one is not the folder owner's, whose rights alone a grant may widen.
fn passes_for(place: &Place, path: &Path, owner: u32, agent: (&str, u32, &[u32])) -> Result<Vec<Pass>, String> {
    let mut users: Vec<(String, u32, &[u32])> = vec![(agent.0.to_string(), agent.1, agent.2)];
    if let Some((uid, gids)) = &place.service {
        users.push((SERVICE.to_string(), *uid, gids));
    }
    let mut passes = Vec::new();
    for folder in above(path) {
        let fd = open_folder(&folder)?;
        let st = stat_fd(fd.as_raw_fd())?;
        let access =
            crate::acl::access_of(fd.as_raw_fd(), st.st_mode).map_err(|err| format!("{}: {err}", folder.display()))?;
        for (key, uid, gids) in &users {
            if !folder_walk::kept_out(fd.as_raw_fd(), &st, *uid, gids)
                .map_err(|err| format!("{}: {err}", folder.display()))?
            {
                continue;
            }
            if st.st_uid != owner {
                return Err(format!(
                    "{} keeps others out and is not the folder's owner's, so the agent cannot be let through it.",
                    folder.display()
                ));
            }
            passes.push((key.clone(), *uid, access.user(*uid), folder.clone()));
        }
    }
    Ok(passes)
}

/// Give `access` to `given` for the agent. Prints `given changed=<n> left=<n>`, or `opens …` where the daemon must
/// restart once to write there; each grant of the agent's that this one now holds, as `replaced=<path>`.
pub fn grant(place: &Place, agent: &str, given: &Path, access: Access) -> Result<String, String> {
    plain(given)?;
    // Never for an agent being removed: what it gave would outlive the user its entries name.
    let _held = crate::removing::starting(agent)?;
    if let Some(daemon) = &place.daemon {
        enter(daemon)?;
    }
    let seen = resolve(given)?;
    let daemon_read_only = read_only(open_folder(&seen)?.as_raw_fd());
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
    if let Some(why) = refusal_of(place, agent, &path, None) {
        return Err(why);
    }
    let top = open_folder(&path)?;
    let st = stat_fd(top.as_raw_fd())?;
    if let Some(why) = refusal_of(place, agent, &path, Some(&st)) {
        return Err(why);
    }
    let ident = Ident::of(top.as_raw_fd())
        .map_err(|err| format!("{}: {err}", path.display()))?
        .granted_at(now_secs());
    if !crate::acl::kept_on(top.as_raw_fd()) {
        return Err(format!(
            "The filesystem at {} keeps no ACLs, so the agent cannot be let in without changing who owns the files there.",
            path.display()
        ));
    }
    let _lock = place.lock()?;
    let mut record = place.record()?;
    let mine = |held: &&Given| held.agent == agent;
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
    // Given again where another folder now stands: the one given first is still the agent's, wherever it went.
    if before.as_ref().is_some_and(|held| !held.ident.is(&ident)) {
        return Err(format!(
            "The agent was let into another folder at {}, since moved or removed: take that one away first, and Remove looks for where it went.",
            path.display()
        ));
    }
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
    let passes = passes_for(place, &path, st.st_uid, (agent, user.uid, &gids))?;
    let who = place.who(user.uid, &st);

    // Written first: a grant cut off from here on is one this record holds, and `revoke` takes back.
    // What another grant over or under this folder put there is that grant's, and goes with it: not "there before".
    let shared = record
        .given
        .iter()
        .any(|held| held.path != path && (inside(&path, &held.path) || inside(&held.path, &path)))
        || record.given.iter().any(|held| held.path == path && held.agent != agent);
    // Nouride's own user's entries, on the folder and in its default ACL, each kept where it was before and nowhere else.
    let (had_service, had_service_default, had_owner) = match &before {
        Some(held) => (held.had_service, held.had_service_default, held.had_owner),
        None if shared => (false, false, false),
        None => {
            let access_acl = crate::acl::access_of(top.as_raw_fd(), st.st_mode).map_err(|err| err.to_string())?;
            let default = crate::acl::read(top.as_raw_fd(), crate::acl::DEFAULT).map_err(|err| err.to_string())?;
            let service = place.service_uid();
            (
                service.is_some_and(|uid| access_acl.user(uid).is_some()),
                service.is_some_and(|uid| default.as_ref().is_some_and(|d| d.user(uid).is_some())),
                default.is_some_and(|d| d.user(st.st_uid).is_some()),
            )
        }
    };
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
        had_service,
        had_service_default,
        had_owner,
        stuck: 0,
        // Given again: when it was first given stays, the time a birth is read against.
        ident: Ident {
            granted: before.as_ref().and_then(|held| held.ident.granted).or(ident.granted),
            ..ident
        },
        path: path.clone(),
    });
    for (key, _, had, folder) in &passes {
        if !record
            .passed
            .iter()
            .any(|passed| &passed.agent == key && &passed.path == folder)
        {
            record.passed.push(Passed {
                agent: key.clone(),
                had: *had,
                path: folder.clone(),
            });
        }
    }
    place.keep(&record)?;
    if opened != was_opened || inner.iter().any(|held| held.opened) {
        place.open_for_daemon(&record)?;
    }

    for (_, uid, _, folder) in &passes {
        let fd = open_folder(folder)?;
        let folder_st = stat_fd(fd.as_raw_fd())?;
        folder_walk::pass(fd.as_raw_fd(), &folder_st, *uid).map_err(|err| {
            format!(
                "The agent cannot pass {}, and its rights there could not be changed: {err}.",
                folder.display()
            )
        })?;
    }
    let mut skip = record.skips();
    // Read and write made read only: what the agent made there is handed over first, as when one is taken away.
    if before.as_ref().is_some_and(|held| held.access == Access::Write) && access == Access::Read {
        let kept = |_: &Path| Kept {
            owner: true,
            service: true,
            service_default: true,
        };
        folder_walk::walk(&top, &path, who, &Change::Take { kept: &kept }, &skip);
    }
    let counts = folder_walk::walk(
        &top,
        &path,
        who,
        &Change::Give {
            write: access == Access::Write,
        },
        &skip,
    );
    record.skipped.retain(|line| !counts.stale.contains(&line.ident));
    for found in &counts.skipped {
        if !skip.iter().any(|kept| kept.same(found)) {
            skip.push(*found);
            record.skipped.push(Skipped {
                agent: agent.to_string(),
                ident: *found,
                grant: path.clone(),
            });
        }
    }
    place.keep(&record)?;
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

/// Seconds since the epoch now: when a grant was made.
fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() as i64)
}

/// How long a grant's folder is given to answer before the lock is taken (`folder_ident::answers`).
const ANSWERS_WITHIN: Duration = Duration::from_secs(3);

/// Where a folder to take back is now.
pub enum Now {
    /// Where it was given while it is still that folder; else looked for by what it is (`folder_ident::find`).
    Found,
    /// Where the person says it is: taken back there only if it is that folder.
    At(PathBuf),
    /// Gone, the person says: taken back wherever it is still found, its line dropped where it is not.
    Gone,
    /// On a drive gone for good, the person says (one that died, or was wiped): its line dropped while that drive is not
    /// connected, as a folder gone is. Asked of a drive that is connected, refused: what is there is taken back as it is.
    DriveGone,
}

/// `path` resolved through its links, a few seconds at most: None where it resolves to nothing; refused where it does
/// not answer.
fn resolved_within(path: &Path) -> Result<Option<PathBuf>, String> {
    let (said, heard) = std::sync::mpsc::channel();
    let asked = path.to_path_buf();
    std::thread::spawn(move || {
        let _ = said.send(resolve(&asked).ok());
    });
    heard.recv_timeout(ANSWERS_WITHIN).map_err(|_| {
        format!(
            "{} did not answer within {} seconds: a drive there may not be answering. Try again once it does.",
            path.display(),
            ANSWERS_WITHIN.as_secs()
        )
    })
}

/// Each of `paths` opened once, a few seconds at most each, before the lock is taken: a hard NFS mount that stopped
/// answering held every grant, revoke and removal of the machine behind the one waiting on it.
fn answering(paths: &[&Path]) -> Result<(), String> {
    match paths.iter().find(|path| !folder_ident::answers(path, ANSWERS_WITHIN)) {
        None => Ok(()),
        Some(path) => Err(format!(
            "{} did not answer within {} seconds: a drive there may not be answering. Try again once it does.",
            path.display(),
            ANSWERS_WITHIN.as_secs()
        )),
    }
}

/// The grant of `given` taken back from the agent, wherever its folder is now. Prints `revoked changed=<n> left=<n>
/// stuck=<n>`, with `at=<path>` where the folder was found moved; `moved` where it is not where it was and was not
/// found, with nothing changed and the grant kept for the person to say where it is; or `absent` where this helper gave
/// the agent nothing there. With anything stuck the grant is kept, to be asked again.
pub fn revoke(place: &Place, agent: &str, given: &Path, now: &Now) -> Result<String, String> {
    plain(given)?;
    enter(&place.host)?;
    // Before the lock: the path as named, what it resolves to through a link, and every grant of the agent's there, each
    // given a few seconds; a link into a mount that does not answer held the lock while it was resolved.
    let real = resolved_within(given)?;
    let held = place.record()?;
    let mut paths: Vec<&Path> = vec![given];
    paths.extend(real.as_deref());
    paths.extend(
        held.given
            .iter()
            .chain(held.let_go.iter())
            .filter(|g| g.agent == agent)
            .map(|g| g.path.as_path()),
    );
    if let Now::At(said) = now {
        paths.push(said);
    }
    answering(&paths)?;
    let _lock = place.lock()?;
    let mut record = place.record()?;
    let names = |held: &Given| held.agent == agent && (held.path == given || Some(&held.path) == real.as_ref());
    // One let go on a drive said gone, asked again: its drive came back, and it is taken back as any grant is.
    if let Some(back) = record
        .let_go
        .iter()
        .position(|held| names(held) && folder_ident::mounted(&held.ident))
    {
        let back = record.let_go.remove(back);
        record.given.push(back);
    }
    let Some(found) = record.given.iter().find(|held| names(held)).cloned() else {
        return Ok("absent\n".into());
    };
    let at = match now {
        Now::At(said) => Some(said_at(said, &found)?),
        Now::Found | Now::Gone | Now::DriveGone => locate(&found),
    };
    // Not found, and no filesystem mounted now is the one it was on: a drive not connected, never a folder gone. Said
    // as such, and never let go for gone: back, its files would bear the agent's entries for the next user of its number.
    if at.is_none() && !folder_ident::mounted(&found.ident) {
        if matches!(now, Now::DriveGone) {
            // Kept as it was, apart: a drive that comes back after all is listed again, its grant taken back then. What
            // the grant passed through above it on folders still connected (a home it is mounted under) is handed back
            // now, as a gone folder's is; what it passed on the gone drive itself stays with it.
            // The deepest folder above it that opens while the drive is away is where the drive was mounted: what was
            // passed there is on the drive's own root, under the empty folder, and stays with it too.
            let mount_point = found
                .path
                .ancestors()
                .skip(1)
                .find(|above| open_dir(above).is_ok())
                .map(Path::to_path_buf);
            let on_drive = |pass: &Passed| open_dir(&pass.path).is_err() || Some(&pass.path) == mount_point.as_ref();
            let (staying, passing): (Vec<Passed>, Vec<Passed>) =
                record.passed.drain(..).partition(|pass| on_drive(pass));
            record.passed = passing;
            take_back(place, &mut record, &found, None)?;
            record.passed.extend(staying);
            record.let_go.push(found.clone());
            place.keep(&record)?;
            if found.opened {
                place.open_for_daemon(&record)?;
            }
            return Ok("revoked changed=0 left=0 stuck=0\n".into());
        }
        if matches!(now, Now::Gone) {
            return Err(format!(
                "The drive {} was on is not connected: connect it, then remove the folder again. If that drive is gone for good, say so instead.",
                found.path.display()
            ));
        }
        return Ok("offline\n".into());
    }
    if matches!(now, Now::DriveGone) {
        return Err(format!(
            "The drive {} was on is connected, so it is not gone: remove the folder as it is.",
            found.path.display()
        ));
    }
    if at.is_none() && !matches!(now, Now::Gone) {
        return Ok("moved\n".into());
    }
    // Said back where it went only as plain text: the daemon reads this answer a line at a time.
    let moved_to = at
        .as_ref()
        .map(|(path, _)| path.clone())
        .filter(|path| *path != found.path && plain(path).is_ok());
    let counts = take_back(place, &mut record, &found, at)?;
    place.keep(&record)?;
    if found.opened {
        place.open_for_daemon(&record)?;
    }
    let mut said = format!(
        "revoked changed={} left={} stuck={}\n",
        counts.changed, counts.left, counts.stuck
    );
    if let Some(to) = moved_to {
        said.push_str(&format!("at={}\n", to.display()));
    }
    Ok(said)
}

/// The folder the person says a grant's folder is now: theirs to name, taken back only where it is that very folder.
fn said_at(said: &Path, found: &Given) -> Result<(PathBuf, OwnedFd), String> {
    plain(said)?;
    let path = resolve(said)?;
    // What a link the person named resolves to is checked as what they typed is.
    plain(&path)?;
    let fd = open_folder(&path)?;
    let now = Ident::of(fd.as_raw_fd()).map_err(|err| format!("{}: {err}", path.display()))?;
    if !found.ident.is(&now) {
        return Err(format!(
            "{} is not the folder the agent was let into as {}.",
            path.display(),
            found.path.display()
        ));
    }
    Ok((path, fd))
}

/// Where a grant's folder is now: where it was given while that is still it, else where it is found by what it is, on
/// its own filesystem beneath the home or the filesystem it was in. None where it was not found.
fn locate(found: &Given) -> Option<(PathBuf, OwnedFd)> {
    if let Some(fd) = still_there(found) {
        return Some((found.path.clone(), fd));
    }
    let homes: Vec<PathBuf> = accounts().into_iter().map(|(_, _, home, _)| home).collect();
    let mut starts = folder_ident::starts(&found.path, &homes);
    for mount in folder_ident::drive_mounts(found.ident.drive, &found.path) {
        if !starts.contains(&mount) {
            starts.push(mount);
        }
    }
    folder_ident::find(&found.ident, &starts, Instant::now() + folder_ident::LOOKING)
}

/// The grant's folder, opened where it was given, while it is still that folder.
fn still_there(found: &Given) -> Option<OwnedFd> {
    let fd = open_dir(&found.path).ok()?;
    Ident::of(fd.as_raw_fd())
        .is_ok_and(|now| found.ident.is(&now))
        .then_some(fd)
}

/// One grant taken off the files and out of the record: the agent's entries, what it made handed to the folder's
/// owner, and the entries above it put back as they were where no other grant needs them. A grant whose hand-over left
/// anything of the agent's stays in the record, with the folders above it: dropped, asking again found nothing to walk,
/// and deleting the agent freed its user's number with its files still in the person's folder.
/// `at`: where its folder is now and opened, found by what it is; None where it is gone, which leaves nothing to walk.
fn take_back(
    place: &Place,
    record: &mut Record,
    found: &Given,
    at: Option<(PathBuf, OwnedFd)>,
) -> Result<Counts, String> {
    record.given.retain(|held| held != found);
    let user = lookup_user(&user_of(&found.agent)).filter(|user| user.gecos == account::marker(&found.agent));
    let mut counts = Counts::default();
    let top_path = at
        .as_ref()
        .map(|(path, _)| path.clone())
        .filter(|path| recordable(path, found.opened))
        .unwrap_or_else(|| found.path.clone());
    // Its user gone, every entry named a number nobody holds: there is nothing of the agent's to take off.
    if let (Some(user), Some((path, top))) = (&user, at) {
        let st = stat_fd(top.as_raw_fd())?;
        // Another grant inside this folder went where it went.
        let now_of = |other: &PathBuf| match other.strip_prefix(&found.path) {
            Ok(rest) if !rest.as_os_str().is_empty() => path.join(rest),
            Ok(_) => path.clone(),
            Err(_) => other.clone(),
        };
        let writing: Vec<PathBuf> = record
            .given
            .iter()
            .filter(|held| held.access == Access::Write)
            .map(|held| now_of(&held.path))
            .collect();
        let any: Vec<PathBuf> = record.given.iter().map(|held| now_of(&held.path)).collect();
        // Nouride's own user passes through toward another grant below too, not only reads inside one.
        // What was there before the grant is the folder's own entry, kept there alone: below it the grant put the same
        // entry on every file, and kept, Nouride's own user went on reading files it never could, 0600 ones too.
        let kept = |here: &Path| Kept {
            owner: (found.had_owner && here == path) || writing.iter().any(|other| inside(here, other)),
            service_default: (found.had_service_default && here == path)
                || any.iter().any(|other| inside(here, other) || inside(other, here)),
            service: (found.had_service && here == path)
                || any.iter().any(|other| inside(here, other) || inside(other, here)),
        };
        let skip = record.skips();
        counts = folder_walk::walk(
            &top,
            &path,
            place.who(user.uid, &st),
            &Change::Take { kept: &kept },
            &skip,
        );
        record.skipped.retain(|line| !counts.stale.contains(&line.ident));
    }
    if counts.stuck > 0 {
        record.given.push(Given {
            stuck: counts.stuck,
            path: top_path,
            ..found.clone()
        });
    }
    // The folders of keys it left out stay in the record: the next grant of this folder, to any agent, leaves them out.
    let mut left = Vec::new();
    for passed in std::mem::take(&mut record.passed) {
        let theirs = passed.agent == found.agent || passed.agent == SERVICE;
        // Needed by a grant below it, or one that holds it and gave it the same entry.
        let needs = |held: &Given| {
            (inside(&held.path, &passed.path) || inside(&passed.path, &held.path))
                && (passed.agent == SERVICE || held.agent == found.agent)
        };
        if !theirs || !inside(&found.path, &passed.path) || record.given.iter().any(needs) {
            left.push(passed);
            continue;
        }
        let uid = if passed.agent == SERVICE {
            place.service_uid()
        } else {
            user.as_ref().map(|user| user.uid)
        };
        if let (Some(uid), Ok(fd)) = (uid, open_dir(&passed.path)) {
            let st = stat_fd(fd.as_raw_fd())?;
            folder_walk::unpass(fd.as_raw_fd(), &st, uid, passed.had)
                .map_err(|err| format!("{}: {err}", passed.path.display()))?;
        }
    }
    record.passed = left;
    Ok(counts)
}

/// Every grant of a deleted agent's taken back, and what it made in those folders handed to each folder's owner. Run
/// once its processes are ended and before its user goes (`account::remove_user`), so nothing it runs makes a file
/// behind the walk, and a number given out again finds no entry and no file waiting for it. What could not be handed
/// over keeps the user, said why.
pub fn forget(place: &Place, agent: &str) -> Result<usize, String> {
    enter(&place.host)?;
    let held = place.record()?;
    let paths: Vec<&Path> = held
        .given
        .iter()
        .chain(held.let_go.iter())
        .filter(|found| found.agent == agent)
        .map(|found| found.path.as_path())
        .collect();
    answering(&paths)?;
    let _lock = place.lock()?;
    let mut record = place.record()?;
    // Grants let go on a drive said gone hold nothing up: taken back where the drive is back, else let go with the user,
    // whose number nothing is given again.
    let let_go: Vec<Given> = record
        .let_go
        .iter()
        .filter(|held| held.agent == agent)
        .cloned()
        .collect();
    record.let_go.retain(|held| held.agent != agent);
    for back in let_go
        .into_iter()
        .filter(|held| folder_ident::mounted(&held.ident) && locate(held).is_some())
    {
        record.given.push(back);
    }
    let theirs: Vec<Given> = record
        .given
        .iter()
        .filter(|held| held.agent == agent)
        .cloned()
        .collect();
    let opened = theirs.iter().any(|held| held.opened);
    let mut stuck = 0;
    // A folder moved and not found is kept, as it is: its rights are on it wherever it went, and the person says where.
    let mut moved: Vec<String> = Vec::new();
    let mut offline: Vec<String> = Vec::new();
    for found in &theirs {
        match locate(found) {
            Some(at) => stuck += take_back(place, &mut record, found, Some(at))?.stuck,
            None if !folder_ident::mounted(&found.ident) => offline.push(found.path.display().to_string()),
            None => moved.push(found.path.display().to_string()),
        }
    }
    // What a kept grant still needs above it stays with it.
    if stuck == 0 && moved.is_empty() && offline.is_empty() {
        record.passed.retain(|passed| passed.agent != agent);
    }
    place.keep(&record)?;
    if opened {
        place.open_for_daemon(&record)?;
    }
    let mut why = Vec::new();
    if stuck > 0 {
        why.push(format!(
            "{stuck} of what {} made in folders it was given could not be handed over",
            user_of(agent)
        ));
    }
    if !moved.is_empty() {
        why.push(format!("{} was moved and is not found", moved.join(" and ")));
    }
    if !offline.is_empty() {
        why.push(format!("{} is on a drive that is not connected", offline.join(" and ")));
    }
    if !why.is_empty() {
        return Err(format!("{}, so the user is left", why.join(", and ")));
    }
    Ok(theirs.len())
}

/// The agent's grants as this helper keeps them, a `given\t<r|rw>\t<path>` line each, with `\tstuck=<n>` where its
/// take-back left what the agent made there, and `\tmoved` where its folder is no longer where it was given: what its
/// card shows beside its settings, so one given and never written there, kept for what is stuck, or moved, is not out
/// of sight.
pub fn list(place: &Place, agent: &str) -> Result<String, String> {
    enter(&place.host)?;
    let record = place.record()?;
    // One let go on a drive said gone is listed again once that drive is connected: its rights there work again.
    let back = record.let_go.iter().filter(|held| folder_ident::mounted(&held.ident));
    Ok(record
        .given
        .iter()
        .chain(back)
        .filter(|held| held.agent == agent)
        .map(|held| {
            let state = if held.stuck > 0 {
                format!("\tstuck={}", held.stuck)
            } else if !folder_ident::answers(&held.path, ANSWERS_WITHIN) {
                // A drive that does not answer is, to the person, one not there: nothing waits on it here either.
                "\toffline".to_string()
            } else if still_there(held).is_some() {
                String::new()
            } else if folder_ident::mounted(&held.ident) {
                "\tmoved".to_string()
            } else {
                "\toffline".to_string()
            };
            format!("given\t{}\t{}{state}\n", held.access.word(), held.path.display())
        })
        .collect())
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
    let homes: Vec<(String, u32, PathBuf)> = accounts().into_iter().map(|(n, u, h, _)| (n, u, h)).collect();
    let own = own_of(&place.workspace, agent);
    let rules = Rules {
        defs: place.defs,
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
    if let Some(held) = record
        .given
        .iter()
        .find(|held| held.agent == agent && inside(&folder, &held.path))
    {
        return Ok(format!("folder={}\nhas={}\n", held.path.display(), held.access.word()));
    }
    let st = open_dir(&folder).ok().and_then(|fd| stat_fd(fd.as_raw_fd()).ok());
    if let Some(why) = refusal_of(place, agent, &folder, st.as_ref()) {
        return Err(why);
    }
    Ok(format!("folder={}\nhas=-\n", folder.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_is_taken_whole_and_as_plain_text_or_not_at_all() {
        assert!(plain(Path::new("/home/tester/projects")).is_ok());
        assert!(plain(Path::new("/home/tester/photos 2026")).is_ok());
        for bad in [
            "relative/dir",
            "/home/tester/../root",
            "/home/./tester",
            "/a\tb",
            "/a\nb",
            "/a\rb",
            "/a\u{7f}b",
        ] {
            assert!(plain(Path::new(bad)).is_err(), "{bad:?}");
        }
        assert!(plain(Path::new(OsStr::from_bytes(b"/mnt/nas/caf\xe9"))).is_err());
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
