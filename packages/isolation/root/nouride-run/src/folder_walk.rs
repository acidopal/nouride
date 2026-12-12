//! The walk that gives an agent its rights in a folder's tree, or takes them back (`folders.rs`). As root, in a tree a
//! person and the agent both write, so nothing here takes a path whole: each entry is opened by descriptor from its
//! folder with no link followed, checked again on the descriptor, and changed through it. The walk stays on the folder's
//! filesystem, leaves a credential folder inside as it is, and changes only what the folder's owner owns, or the agent:
//! a file of anyone else's (a hard link to one of root's, a folder another person keeps there) is left and counted.
//!
//! Nouride's own user is given `r-X` beside the agent: the daemon's file tools (`read`, `glob`, `grep`, the read before
//! an edit) read as it, and what they write is written as the agent (`put`). It writes nothing there itself.

use crate::acl::{self, Acl, R, W, X};
use crate::folder_rules::key_in;
use crate::fsafe::{check, cstr, entries, open_at, stat_at};
use std::ffi::OsStr;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

/// Deeper than any project; past it the walk stops and counts what it did not reach.
const MAX_DEPTH: u32 = 128;

/// Whose rights, in whose folder.
#[derive(Clone, Copy)]
pub struct Who {
    pub agent: u32,
    /// Nouride's own user, read in beside the agent; None where it is root, which needs no entry.
    pub service: Option<u32>,
    /// The folder's owner: only what they own is changed, and what the agent makes stays theirs to edit.
    pub owner: u32,
    pub owner_gid: u32,
}

/// What the walk does at each entry.
pub enum Change<'a> {
    /// Read and write (`rwX`), or read (`r-X`), with the same as a default ACL on each folder.
    Give { write: bool },
    /// The agent's entries taken off; the owner's default entry and Nouride's own user's too, where `kept` says no
    /// other grant needs them there.
    Take {
        kept: &'a dyn Fn(&Path) -> Kept,
        hand_over: bool,
    },
}

/// What another grant still needs at a path: the owner's default entry (one to write covers it), and Nouride's own
/// user's (any covers it).
#[derive(Clone, Copy)]
pub struct Kept {
    pub owner: bool,
    pub service: bool,
}

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Counts {
    pub changed: u64,
    pub left: u64,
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

/// The change made on one open entry. Whether it changed anything, or an error for one that could not be changed.
fn apply(fd: RawFd, st: &libc::stat, dir: bool, path: &Path, who: Who, change: &Change) -> std::io::Result<bool> {
    let access = acl::access_of(fd, st.st_mode)?;
    let mut changed = false;
    match change {
        Change::Give { write } => {
            let mut given = access.with_user(who.agent, rights(*write, dir, st.st_mode));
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
                let default = acl::read(fd, acl::DEFAULT)?.unwrap_or_else(|| access.base());
                let mut wanted = default.with_user(who.agent, rights(*write, true, 0));
                if let Some(service) = who.service {
                    wanted = wanted.with_user(service, R | X);
                }
                if *write && who.owner != 0 && who.owner != who.agent {
                    wanted = wanted.with_user(who.owner, R | W | X);
                }
                if wanted != default {
                    acl::write(fd, acl::DEFAULT, &wanted)?;
                    changed = true;
                }
            }
        }
        Change::Take { kept, hand_over } => {
            let kept = kept(path);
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
                    if let (Some(service), false) = (who.service, kept.service) {
                        left = left.without_user(service);
                    }
                    if !left.names_anyone() {
                        acl::remove_default(fd)?;
                        changed = true;
                    } else if left != default {
                        acl::write(fd, acl::DEFAULT, &left)?;
                        changed = true;
                    }
                }
            }
            // A deleted agent's own files become the folder owner's, so a user made later under its number finds none.
            if *hand_over && st.st_uid == who.agent {
                check(unsafe { libc::fchown(fd, who.owner, who.owner_gid) })?;
                changed = true;
            }
        }
    }
    Ok(changed)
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

/// The folder itself, then everything in it, as `change` says. `top` is the folder, opened by `fsafe::open_dir`.
pub fn walk(top: &OwnedFd, path: &Path, who: Who, change: &Change) -> Counts {
    let mut counts = Counts::default();
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    if check(unsafe { libc::fstat(top.as_raw_fd(), &mut st) }).is_err() {
        counts.left += 1;
        return counts;
    }
    match apply(top.as_raw_fd(), &st, true, path, who, change) {
        Ok(true) => counts.changed += 1,
        Ok(false) => {}
        Err(_) => counts.left += 1,
    }
    walk_in(top.as_raw_fd(), path, st.st_dev, 0, who, change, &mut counts);
    counts
}

fn walk_in(dir: RawFd, path: &Path, dev: libc::dev_t, depth: u32, who: Who, change: &Change, counts: &mut Counts) {
    if depth >= MAX_DEPTH {
        counts.left += 1;
        return;
    }
    let Ok(names) = entries(dir) else {
        counts.left += 1;
        return;
    };
    for name in names {
        let Ok(seen) = stat_at(dir, &name) else { continue };
        let is_dir = kind(&seen) == libc::S_IFDIR;
        // A link, a device, a socket or a pipe: no rights of its own to give, and nothing to follow.
        if !is_dir && kind(&seen) != libc::S_IFREG {
            continue;
        }
        let child = path.join(OsStr::from_bytes(&name));
        let theirs = seen.st_uid != who.owner && seen.st_uid != who.agent;
        if seen.st_dev != dev || theirs || (is_dir && key_in(&child).is_some()) {
            counts.left += 1;
            continue;
        }
        let Some((fd, st)) = open_entry(dir, &name, &seen) else {
            counts.left += 1;
            continue;
        };
        match apply(fd.as_raw_fd(), &st, is_dir, &child, who, change) {
            Ok(true) => counts.changed += 1,
            Ok(false) => {}
            Err(_) => counts.left += 1,
        }
        if is_dir {
            walk_in(fd.as_raw_fd(), &child, dev, depth + 1, who, change, counts);
        }
    }
}

/// `--x` for the agent on a folder above the one it is given, where its rights there keep it out. Whether this added
/// the entry: one it already had is not this grant's to take back.
pub fn pass(fd: RawFd, st: &libc::stat, agent: u32, gids: &[u32]) -> std::io::Result<bool> {
    let access = acl::access_of(fd, st.st_mode)?;
    if access.allows(st.st_uid, st.st_gid, agent, gids, X) {
        return Ok(false);
    }
    let had = access.user(agent);
    acl::write(fd, acl::ACCESS, &access.with_user(agent, had.unwrap_or(0) | X))?;
    Ok(had.is_none())
}

/// The agent's entry taken off a folder above one it was given.
pub fn unpass(fd: RawFd, st: &libc::stat, agent: u32) -> std::io::Result<()> {
    let access: Acl = acl::access_of(fd, st.st_mode)?;
    if access.user(agent).is_some() {
        acl::write(fd, acl::ACCESS, &access.without_user(agent))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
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
