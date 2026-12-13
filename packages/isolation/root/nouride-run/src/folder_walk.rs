//! The walk that gives an agent its rights in a folder's tree, or takes them back (`folders.rs`). As root, in a tree a
//! person and the agent both write, so nothing here takes a path whole: each entry is opened by descriptor from its
//! folder with no link followed, checked again on the descriptor, and changed through it. The walk stays on the folder's
//! filesystem, leaves a credential folder inside as it is, and changes only what the folder's owner owns, or the agent:
//! a file of anyone else's (a hard link to one of root's, a folder another person keeps there) is left and counted.
//!
//! Nouride's own user is given `r-X` beside the agent: the daemon's file tools (`read`, `glob`, `grep`, the read before
//! an edit) read as it, and what they write is written as the agent (`put`). It writes nothing there itself.

use crate::acl::{self, Acl, R, W, X};
use crate::folder_ident::{born_at, mount_points, Ident};
use crate::folder_rules::key_in;
use crate::fsafe::{check, cstr, entries, open_at, stat_at};
use std::ffi::OsStr;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

/// Deeper than any project; past it the walk stops and counts what it did not reach.
const MAX_DEPTH: u32 = 128;
/// How deep a hand-over goes: whatever a deleted agent made has to be handed over, so it goes much deeper, and what it
/// still cannot reach is counted as stuck, which keeps the agent's user (`folders::forget`).
const HAND_OVER_DEPTH: u32 = 512;

/// Whose rights, in whose folder.
#[derive(Clone, Copy)]
pub struct Who {
    pub agent: u32,
    /// Nouride's own user, read in beside the agent; None where it is root, which needs no entry.
    pub service: Option<u32>,
    /// The folder's owner: only what they own is changed, and what the agent makes stays theirs to edit.
    pub owner: u32,
    pub owner_gid: u32,
    /// The system's umask (`/etc/login.defs`): a new default ACL gives the owning group and others no more than it
    /// lets a new file have, since the kernel no longer applies a person's umask under one.
    pub umask: u32,
}

/// What the walk does at each entry.
pub enum Change<'a> {
    /// Read and write (`rwX`), or read (`r-X`), with the same as a default ACL on each folder.
    Give { write: bool },
    /// The agent's entries taken off; the owner's default entry and Nouride's own user's too, where `kept` says nothing
    /// else needs them there; and what the agent made handed to the folder's owner.
    Take { kept: &'a dyn Fn(&Path) -> Kept },
}

/// What is still needed at a path, so a take leaves it: the owner's default entry and Nouride's own user's, each
/// where another grant covers the path or the entry was there before this one.
#[derive(Clone, Copy)]
pub struct Kept {
    pub owner: bool,
    pub service: bool,
    /// Nouride's own user's entry in a folder's default ACL, apart from its entry on the folder itself.
    pub service_default: bool,
}

#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub struct Counts {
    pub changed: u64,
    pub left: u64,
    /// The agent's own entries a take could not hand over.
    pub stuck: u64,
    /// Folders of keys inside, left out by what they are: a later walk leaves them out whatever they are named then.
    pub skipped: Vec<Ident>,
    /// Folders of keys an earlier walk left out whose inode is another folder now (born later): their lines go.
    pub stale: Vec<Ident>,
}

fn kind(st: &libc::stat) -> u32 {
    st.st_mode & libc::S_IFMT
}

/// The rights a file or a folder gets: `X` as `setfacl` reads it, run only where someone may already run it.
fn rights(write: bool, dir: bool, mode: u32) -> u16 {
    let base = if write { R | W } else { R };
    if dir || mode & 0o111 != 0 {
        base | X
    } else {
        base
    }
}

/// What a walk carries from entry to entry.
struct Walk<'a> {
    who: Who,
    change: &'a Change<'a>,
    /// Folders of keys a grant before left out.
    skip: &'a [Ident],
    /// The filesystem walked: the walk stays on it.
    fsid: u64,
    /// The drive it is on (`folder_ident::drive_of`): a folder of keys left out is known on it under another fsid too.
    drive: Option<u64>,
    /// When the walk began, in seconds: kept with a folder of keys it leaves out, as a grant keeps its time.
    at: i64,
    /// The mount points beneath the folder walked: left as they are before anything there is looked at.
    mounts: std::collections::HashSet<std::path::PathBuf>,
    counts: Counts,
}

impl Walk<'_> {
    fn give(&self, fd: RawFd, st: &libc::stat, dir: bool, write: bool) -> std::io::Result<bool> {
        let who = self.who;
        let access = acl::access_of(fd, st.st_mode)?;
        let mut changed = false;
        let mut given = access.with_user(who.agent, rights(write, dir, st.st_mode));
        if let Some(service) = who.service {
            given = given.with_user(
                service,
                given.user(service).unwrap_or(0) | rights(false, dir, st.st_mode),
            );
        }
        if given != access {
            acl::write(fd, acl::ACCESS, &given)?;
            changed = true;
        }
        if dir {
            let default = acl::read(fd, acl::DEFAULT)?.unwrap_or_else(|| access.base().under_umask(who.umask));
            let mut wanted = default.with_user(who.agent, rights(write, true, 0));
            if let Some(service) = who.service {
                wanted = wanted.with_user(service, default.user(service).unwrap_or(0) | R | X);
            }
            if write && who.owner != who.agent {
                wanted = wanted.with_user(who.owner, R | W | X);
            }
            if wanted != default {
                acl::write(fd, acl::DEFAULT, &wanted)?;
                changed = true;
            }
        }
        Ok(changed)
    }

    fn take(
        &mut self,
        fd: RawFd,
        st: &libc::stat,
        at: (&Path, Option<RawFd>),
        dir: bool,
        kept: &dyn Fn(&Path) -> Kept,
    ) -> std::io::Result<bool> {
        let who = self.who;
        let (path, parent) = at;
        let kept = kept(path);
        // What the agent made becomes the folder owner's, its ACLs as the owner making it there would have had them:
        // neither the agent after its folder is taken away, nor a user made later under its number, nor anyone the agent
        // named in an entry of its own (`g:nr-agents:rwx`, a default `o::rwx`) keeps a way in.
        let made = st.st_uid == who.agent;
        if made {
            check(unsafe { libc::fchown(fd, who.owner, who.owner_gid) })?;
            let inherited = match parent {
                Some(parent) => acl::read(parent, acl::DEFAULT)?,
                None => None,
            };
            rebuild(fd, st, dir, inherited.as_ref(), who.umask)?;
        }
        let mut st = *st;
        check(unsafe { libc::fstat(fd, &mut st) })?;
        let access = acl::access_of(fd, st.st_mode)?;
        let mut changed = made;
        let mut left = access.without_user(who.agent);
        if let (Some(service), false) = (who.service, kept.service) {
            left = left.without_user(service);
        }
        if left != access {
            acl::write(fd, acl::ACCESS, &left)?;
            changed = true;
        }
        if dir {
            if let Some(default) = acl::read(fd, acl::DEFAULT)? {
                let mut left = default.without_user(who.agent);
                if !kept.owner {
                    left = left.without_user(who.owner);
                }
                if let (Some(service), false) = (who.service, kept.service_default) {
                    left = left.without_user(service);
                }
                // Taken off whole only where it is what a grant starts one from: one the person set that names nobody
                // (`setfacl -d -m o::r`) is theirs, and stays.
                if !left.names_anyone() && left == left_access(fd, &st)?.base().under_umask(who.umask) {
                    acl::remove_default(fd)?;
                    changed = true;
                } else if left != default {
                    acl::write(fd, acl::DEFAULT, &left)?;
                    changed = true;
                }
            }
        }
        // And shut to its group's and others' writing, which the folder's default ACL may have let them.
        if made {
            shut(fd)?;
        }
        Ok(changed)
    }

    fn apply(&mut self, fd: RawFd, st: &libc::stat, dir: bool, at: (&Path, Option<RawFd>)) {
        let done = match self.change {
            Change::Give { write } => self.give(fd, st, dir, *write),
            Change::Take { kept } => self.take(fd, st, at, dir, *kept),
        };
        match done {
            Ok(true) => self.counts.changed += 1,
            Ok(false) => {}
            Err(_) => {
                self.counts.left += 1;
                // Taking back, a file that still bears the agent (its own, or an entry naming it) is stuck: counted only as
                // left, its grant was dropped and its user's number freed with the entry still there for the next user
                // given it (a read-only remount, a full disk, an error of the disk itself).
                if matches!(self.change, Change::Take { .. }) && bears(fd, self.who.agent) {
                    self.counts.stuck += 1;
                }
            }
        }
    }

    /// Whether `name` in `dir` is a folder of keys an earlier walk left out: its filesystem and inode, and its birth. One
    /// born after is a folder made under an inode given out again, not it, and its line is said to be stale.
    fn skipped(&mut self, dir: RawFd, name: &[u8], seen: &libc::stat) -> bool {
        let lines = skip_lines(self.skip, self.fsid, self.drive, seen.st_ino);
        if lines.is_empty() {
            return false;
        }
        let now = Ident {
            fsid: self.fsid,
            ino: seen.st_ino,
            born: born_at(dir, name),
            drive: self.drive,
            granted: None,
        };
        if lines.iter().any(|line| line.is(&now)) {
            return true;
        }
        // Stale only on its own filesystem: one on another subvolume of the same drive counts its inodes apart.
        for line in lines.into_iter().filter(|line| line.fsid == self.fsid) {
            if !self.counts.stale.contains(line) {
                self.counts.stale.push(*line);
            }
        }
        false
    }

    fn walk_in(&mut self, dir: RawFd, path: &Path, dev: libc::dev_t, depth: u32) {
        let taking = matches!(self.change, Change::Take { .. });
        // Taking back, what cannot be listed, opened or reached may still bear the agent's entries: stuck, never only left.
        let Ok(names) = entries(dir) else {
            self.counts.left += 1;
            self.counts.stuck += u64::from(taking);
            return;
        };
        for name in names {
            // Another filesystem mounted here is left as it is, before it is looked at: one that does not answer would
            // hold the walk, and the helper's lock with it.
            if !self.mounts.is_empty() && self.mounts.contains(&path.join(OsStr::from_bytes(&name))) {
                self.counts.left += 1;
                continue;
            }
            let Ok(seen) = stat_at(dir, &name) else { continue };
            let is_dir = kind(&seen) == libc::S_IFDIR;
            // A link, a device, a socket or a pipe: no rights of its own to give, and nothing to follow.
            if !is_dir && kind(&seen) != libc::S_IFREG {
                continue;
            }
            let child = path.join(OsStr::from_bytes(&name));
            let agents = seen.st_uid == self.who.agent;
            let theirs = seen.st_uid != self.who.owner && !agents;
            // A folder of keys is left out by its name and, once left out, by what it is: renamed, it is still one.
            let keys = is_dir && (key_in(&child).is_some() || self.skipped(dir, &name, &seen));
            // What the agent made is handed over wherever it is, a folder of keys of its own making too.
            if seen.st_dev != dev || theirs || (keys && !(taking && agents)) {
                if keys && seen.st_dev == dev {
                    let ident = Ident {
                        fsid: self.fsid,
                        ino: seen.st_ino,
                        born: born_at(dir, &name),
                        drive: self.drive,
                        granted: Some(self.at),
                    };
                    if !self.counts.skipped.iter().any(|kept| kept.same(&ident)) {
                        self.counts.skipped.push(ident);
                    }
                }
                self.counts.left += 1;
                continue;
            }
            let cap = if taking { HAND_OVER_DEPTH } else { MAX_DEPTH };
            if is_dir && depth + 1 >= cap {
                self.counts.left += 1;
                self.counts.stuck += u64::from(taking);
                continue;
            }
            let Some((fd, st)) = open_entry(dir, &name, &seen) else {
                self.counts.left += 1;
                self.counts.stuck += u64::from(taking);
                continue;
            };
            // A file linked from elsewhere too is read, never written: its other names are the person's elsewhere.
            if let (Change::Give { write: true }, false, true) = (self.change, is_dir, st.st_nlink > 1) {
                match self.give(fd.as_raw_fd(), &st, false, false) {
                    Ok(true) => self.counts.changed += 1,
                    Ok(false) => {}
                    Err(_) => {}
                }
                self.counts.left += 1;
                continue;
            }
            self.apply(fd.as_raw_fd(), &st, is_dir, (&child, Some(dir)));
            if is_dir {
                self.walk_in(fd.as_raw_fd(), &child, dev, depth + 1);
            }
        }
    }
}

/// Whether an open file bears the agent: owned by it, or named by it in either of its ACLs. Unreadable, it may.
fn bears(fd: RawFd, agent: u32) -> bool {
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    if check(unsafe { libc::fstat(fd, &mut st) }).is_err() {
        return true;
    }
    let named = |which| acl::read(fd, which).map(|acl| acl.is_some_and(|acl| acl.user(agent).is_some()));
    st.st_uid == agent || named(acl::ACCESS).unwrap_or(true) || named(acl::DEFAULT).unwrap_or(true)
}

/// The access ACL an open file has now, read again after it was written.
fn left_access(fd: RawFd, st: &libc::stat) -> std::io::Result<Acl> {
    let mut now = *st;
    check(unsafe { libc::fstat(fd, &mut now) })?;
    acl::access_of(fd, now.st_mode)
}

/// What the agent made, its ACLs made again as they would be had the owner made it there, with the rights it has now:
/// the folder's default ACL held to its mode, as the kernel makes a new file's, and the same default on a folder; where
/// the folder has none, no ACL and the system's umask. An entry only the agent set, on it or in its default, goes.
fn rebuild(fd: RawFd, st: &libc::stat, dir: bool, inherited: Option<&Acl>, umask: u32) -> std::io::Result<()> {
    match inherited {
        Some(default) => {
            acl::write(fd, acl::ACCESS, &default.created(st.st_mode & 0o777))?;
            if dir {
                acl::write(fd, acl::DEFAULT, default)?;
            }
        }
        None => {
            let bits = acl::access_of(fd, st.st_mode)?.base_mode() & !umask & 0o777;
            // Never setuid or setgid: `st` is from before the chown, which cleared them, and put back they made a file the
            // person now owns run as the person until `shut`. The mode first, then the ACL gone: in between, the group bits
            // would still be the agent's old mask. A folder keeps its sticky bit.
            check(unsafe { libc::fchmod(fd, rebuilt_mode(st.st_mode, bits, dir)) })?;
            acl::remove(fd, acl::ACCESS)?;
            if dir {
                acl::remove_default(fd)?;
            }
        }
    }
    Ok(())
}

/// The mode a file the agent made is given back with, where no default ACL above says it: `bits`, and a folder's sticky
/// bit, never setuid or setgid.
fn rebuilt_mode(mode: libc::mode_t, bits: libc::mode_t, dir: bool) -> libc::mode_t {
    let sticky = if dir { mode & 0o1000 } else { 0 };
    sticky | (bits & 0o777)
}

/// What the agent made, once it is the owner's: no setuid or setgid, and neither its group nor others write it. With an
/// ACL the mode's group bits are its mask, which every named user's rights pass through: taken off the mode, writing
/// went from another agent given the same folder. The owning group's own entry loses it instead.
fn shut(fd: RawFd) -> std::io::Result<()> {
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    check(unsafe { libc::fstat(fd, &mut st) })?;
    let mode = st.st_mode & 0o7777;
    if acl::read(fd, acl::ACCESS)?.is_none() {
        return check(unsafe { libc::fchmod(fd, mode & !0o6022) }).map(|_| ());
    }
    check(unsafe { libc::fchmod(fd, mode & !0o6002) })?;
    if let Some(now) = acl::read(fd, acl::ACCESS)? {
        let shut = now.without_group_writing();
        if shut != now {
            acl::write(fd, acl::ACCESS, &shut)?;
        }
    }
    Ok(())
}

/// An entry of `dir` opened, a folder or a regular file, never through a link; and its type and owner checked again on
/// the descriptor, so an entry swapped after it was looked at is not the one changed.
fn open_entry(dir: RawFd, name: &[u8], seen: &libc::stat) -> Option<(OwnedFd, libc::stat)> {
    let fd = if kind(seen) == libc::S_IFDIR {
        open_at(dir, name).ok()?
    } else {
        let c = cstr(name).ok()?;
        let flags = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_NOCTTY | libc::O_CLOEXEC;
        // Not leaving the person's files a new access time where the kernel lets root say so.
        let mut raw = unsafe { libc::openat(dir, c.as_ptr(), flags | libc::O_NOATIME) };
        if raw < 0 {
            raw = unsafe { libc::openat(dir, c.as_ptr(), flags) };
        }
        unsafe { OwnedFd::from_raw_fd(check(raw).ok()?) }
    };
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    check(unsafe { libc::fstat(fd.as_raw_fd(), &mut st) }).ok()?;
    (st.st_dev == seen.st_dev && st.st_ino == seen.st_ino && kind(&st) == kind(seen) && st.st_uid == seen.st_uid)
        .then_some((fd, st))
}

/// The folder itself, then everything in it, as `change` says. `top` is the folder, opened by `fsafe::open_dir`;
/// `skip`, the folders of keys an earlier walk left out.
pub fn walk(top: &OwnedFd, path: &Path, who: Who, change: &Change, skip: &[Ident]) -> Counts {
    let mut walk = Walk {
        who,
        change,
        skip,
        fsid: 0,
        drive: None,
        at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_secs() as i64),
        mounts: mount_points()
            .into_iter()
            .filter(|mount| mount.as_path() != path && mount.starts_with(path))
            .collect(),
        counts: Counts::default(),
    };
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    let Ok(on) = Ident::of(top.as_raw_fd()) else {
        walk.counts.left += 1;
        return walk.counts;
    };
    walk.fsid = on.fsid;
    walk.drive = on.drive;
    if check(unsafe { libc::fstat(top.as_raw_fd(), &mut st) }).is_err() {
        walk.counts.left += 1;
        return walk.counts;
    }
    walk.apply(top.as_raw_fd(), &st, true, (path, None));
    walk.walk_in(top.as_raw_fd(), path, st.st_dev, 0);
    walk.counts
}

/// Whether the agent is kept out of a folder above the one it is given: its rights there, as the kernel reads them.
pub fn kept_out(fd: RawFd, st: &libc::stat, agent: u32, gids: &[u32]) -> std::io::Result<bool> {
    Ok(!acl::access_of(fd, st.st_mode)?.allows(st.st_uid, st.st_gid, agent, gids, X))
}

/// `--x` for the agent on a folder above the one it is given. What its entry was before, to put back: None for none.
pub fn pass(fd: RawFd, st: &libc::stat, agent: u32) -> std::io::Result<Option<u16>> {
    let access = acl::access_of(fd, st.st_mode)?;
    let had = access.user(agent);
    acl::write(fd, acl::ACCESS, &access.with_user(agent, had.unwrap_or(0) | X))?;
    Ok(had)
}

/// The agent's entry on a folder above one it was given put back as it was: taken off where it had none.
pub fn unpass(fd: RawFd, st: &libc::stat, agent: u32, had: Option<u16>) -> std::io::Result<()> {
    let access: Acl = acl::access_of(fd, st.st_mode)?;
    let back = match had {
        Some(perm) => access.with_user(agent, perm),
        None => access.without_user(agent),
    };
    if back != access {
        acl::write(fd, acl::ACCESS, &back)?;
    }
    Ok(())
}

/// The line of a folder of keys left out for inode `ino` of the filesystem walked: on its fsid, or on its drive where
/// the fsid moved (XFS, vfat and exFAT take theirs from the device number, which changes across a reboot).
fn skip_lines(skip: &[Ident], fsid: u64, drive: Option<u64>, ino: u64) -> Vec<&Ident> {
    skip.iter()
        .filter(|line| line.fsid == fsid || (line.drive.is_some() && line.drive == drive))
        .filter(|line| line.ino == ino)
        .collect()
}

#[cfg(test)]
mod tests {

    #[test]
    fn a_folder_of_keys_left_out_is_known_on_its_drive_and_by_the_time_it_was_seen() {
        let line = Ident {
            fsid: 1,
            ino: 7,
            born: Some((50, 0)),
            drive: Some(9),
            granted: Some(100),
        };
        // The drive's fsid moved: found by the drive, and the same folder by its birth.
        let found = skip_lines(std::slice::from_ref(&line), 2, Some(9), 7);
        assert!(found[0].is(&Ident {
            fsid: 2,
            granted: None,
            ..line
        }));
        assert!(skip_lines(std::slice::from_ref(&line), 2, Some(8), 7).is_empty());
        assert!(skip_lines(std::slice::from_ref(&line), 2, None, 7).is_empty());
        // Two subvolumes of one drive count inodes apart: both lines are candidates, each judged on its own.
        let other = Ident {
            fsid: 3,
            born: Some((70, 0)),
            ..line
        };
        let both = [other, line];
        assert_eq!(skip_lines(&both, 1, Some(9), 7).len(), 2);
        // Seen when its filesystem kept no birth, which it keeps now: the same folder where it was born before.
        let unborn = Ident { born: None, ..line };
        assert!(unborn.is(&Ident {
            born: Some((90, 0)),
            granted: None,
            ..line
        }));
        assert!(!unborn.is(&Ident {
            born: Some((150, 0)),
            granted: None,
            ..line
        }));
    }

    #[test]
    fn what_the_agent_made_is_given_back_never_setuid_or_setgid_and_a_folder_keeps_its_sticky_bit() {
        assert_eq!(rebuilt_mode(0o104755, 0o755, false), 0o755);
        assert_eq!(rebuilt_mode(0o102755, 0o750, false), 0o750);
        assert_eq!(rebuilt_mode(0o047777, 0o755, true), 0o1755);
        assert_eq!(rebuilt_mode(0o040755, 0o755, true), 0o755);
    }

    use super::*;

    #[test]
    fn an_entry_swapped_for_a_link_after_it_was_looked_at_is_not_opened() {
        // Under /tmp: `open_dir` opens every folder on the way, which a temporary folder set elsewhere may not let it.
        let base = Path::new("/tmp").join(format!("nr-walk-swap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tree/sub")).unwrap();
        std::fs::create_dir_all(base.join("elsewhere")).unwrap();
        std::fs::write(base.join("tree/file"), "x").unwrap();
        let tree = crate::fsafe::open_dir(&base.join("tree")).unwrap();
        let sub = stat_at(tree.as_raw_fd(), b"sub").unwrap();
        let file = stat_at(tree.as_raw_fd(), b"file").unwrap();
        // Looked at, then swapped: the folder for a link to another, the file for a link to another file.
        std::fs::remove_dir(base.join("tree/sub")).unwrap();
        std::os::unix::fs::symlink(base.join("elsewhere"), base.join("tree/sub")).unwrap();
        std::fs::remove_file(base.join("tree/file")).unwrap();
        std::fs::write(base.join("elsewhere/target"), "y").unwrap();
        std::os::unix::fs::symlink(base.join("elsewhere/target"), base.join("tree/file")).unwrap();
        assert!(open_entry(tree.as_raw_fd(), b"sub", &sub).is_none());
        assert!(open_entry(tree.as_raw_fd(), b"file", &file).is_none());
        // Swapped for another real entry of the same name: not the one looked at either.
        std::fs::remove_file(base.join("tree/file")).unwrap();
        std::fs::write(base.join("tree/file"), "z").unwrap();
        assert!(open_entry(tree.as_raw_fd(), b"file", &file).is_none());
        let again = stat_at(tree.as_raw_fd(), b"file").unwrap();
        assert!(open_entry(tree.as_raw_fd(), b"file", &again).is_some());
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn x_is_given_to_a_folder_and_to_a_file_someone_may_already_run() {
        assert_eq!(rights(true, true, 0o700), R | W | X);
        assert_eq!(rights(true, false, 0o644), R | W);
        assert_eq!(rights(true, false, 0o744), R | W | X);
        assert_eq!(rights(false, true, 0o700), R | X);
        assert_eq!(rights(false, false, 0o600), R);
        assert_eq!(rights(false, false, 0o701), R | X);
    }
}
