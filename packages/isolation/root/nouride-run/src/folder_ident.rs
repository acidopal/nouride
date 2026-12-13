//! Which folder a grant was, and which folders of keys a walk left out: the filesystem's own id (`statfs`'s `f_fsid`,
//! which a btrfs subvolume or an NFS mount keeps across a reboot where `st_dev` does not), the inode, and when it was
//! made (`statx`'s birth time), kept in the record (`folder_record.rs`). A path names whatever is there now: a folder
//! moved or renamed keeps all three, and one made later in its place, or under an inode freed and given out again, has
//! another inode or another birth. Where a filesystem keeps no birth time, the filesystem and the inode alone say it.
//!
//! A grant whose folder is no longer where it was is looked for (`find`): by its identity, on its own filesystem, from
//! the nearest folder still there above where it was, then from the top of the home or the filesystem it was in,
//! folder by folder with no link followed, for a few seconds at most. Nothing is changed while looking.

use crate::fsafe::{check, entries, is_dir, open_at, open_dir, stat_at};
use std::collections::VecDeque;
use std::ffi::{CString, OsStr};
use std::io;
use std::os::fd::{AsRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// How long a moved folder is looked for, at most.
pub const LOOKING: Duration = Duration::from_secs(5);
/// How many folders are listed while looking, at most: a home of many projects is a few hundred thousand.
const MOST_FOLDERS: usize = 500_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ident {
    pub fsid: u64,
    pub ino: u64,
    /// Seconds and nanoseconds of its birth; None where the filesystem keeps none.
    pub born: Option<(i64, u32)>,
}

/// The filesystem's own id, of what `fd` is open on. Where it gives none (`f_fsid` 0: an older tmpfs, many FUSE
/// filesystems, some NFS setups), one made from its mount instead (`mount_id`): with only the inode left to tell two
/// folders apart, a share swapped in under the same mount point, its root's inode the same number, was taken for the
/// folder given.
pub fn fsid_of(fd: RawFd) -> io::Result<u64> {
    let mut vfs: libc::statfs = unsafe { std::mem::zeroed() };
    check(unsafe { libc::fstatfs(fd, &mut vfs) })?;
    // Two ints the kernel fills, behind a private field.
    let raw = unsafe { std::mem::transmute::<libc::fsid_t, [i32; 2]>(vfs.f_fsid) };
    let own = (u64::from(raw[0] as u32) << 32) | u64::from(raw[1] as u32);
    if own != 0 {
        return Ok(own);
    }
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    check(unsafe { libc::fstat(fd, &mut st) })?;
    let mountinfo = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    Ok(mount_id(&mountinfo, st.st_dev))
}

/// An id for a filesystem that gives none, from the mount it is on (`/proc/self/mountinfo`): its device, its type and
/// its source, hashed, its top bit set so it is never a filesystem's own of 0. Mounted again elsewhere, or as another
/// device, it is another id: such a folder is then not found, which asks the person, never taken for another.
pub fn mount_id(mountinfo: &str, dev: libc::dev_t) -> u64 {
    let wanted = format!("{}:{}", libc::major(dev), libc::minor(dev));
    let line = mountinfo
        .lines()
        .find(|line| line.split(' ').nth(2) == Some(wanted.as_str()))
        .unwrap_or("");
    let after = line.split(" - ").nth(1).unwrap_or("");
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in wanted.bytes().chain(*b"|").chain(after.bytes()) {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash | (1 << 63)
}

/// Whether any filesystem mounted now is the one `fsid` names: none is a drive not connected, never a folder moved.
pub fn mounted(fsid: u64) -> bool {
    let mountinfo = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    mountinfo
        .lines()
        .filter_map(|line| line.split(' ').nth(4))
        .any(|point| {
            let point = point.replace("\\040", " ");
            open_dir(Path::new(&point)).is_ok_and(|fd| fsid_of(fd.as_raw_fd()).ok() == Some(fsid))
        })
}

/// When `name` in `dir` was made, no link followed; `dir` itself where `name` is empty. None where the filesystem keeps
/// no birth time, or the kernel cannot say.
pub fn born_at(dir: RawFd, name: &[u8]) -> Option<(i64, u32)> {
    let c = CString::new(name).ok()?;
    let mut sx: libc::statx = unsafe { std::mem::zeroed() };
    let flags = libc::AT_SYMLINK_NOFOLLOW | if name.is_empty() { libc::AT_EMPTY_PATH } else { 0 };
    if unsafe { libc::statx(dir, c.as_ptr(), flags, libc::STATX_BTIME, &mut sx) } != 0 {
        return None;
    }
    (sx.stx_mask & libc::STATX_BTIME != 0).then_some((sx.stx_btime.tv_sec, sx.stx_btime.tv_nsec))
}

impl Ident {
    /// What is open on `fd`.
    pub fn of(fd: RawFd) -> io::Result<Ident> {
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        check(unsafe { libc::fstat(fd, &mut st) })?;
        Ok(Ident {
            fsid: fsid_of(fd)?,
            ino: st.st_ino,
            born: born_at(fd, b""),
        })
    }

    /// Whether `now` is this folder: its filesystem and inode, and its birth. Born on one side and not said on the other,
    /// it is another: a filesystem that keeps births keeps them for every folder.
    pub fn is(&self, now: &Ident) -> bool {
        self.fsid == now.fsid && self.ino == now.ino && self.born == now.born
    }

    /// `<fsid in hex>:<inode>:<seconds>.<nanoseconds>`, `-` for no birth time.
    pub fn render(&self) -> String {
        let born = self
            .born
            .map_or("-".to_string(), |(secs, nanos)| format!("{secs}.{nanos:09}"));
        format!("{:x}:{}:{born}", self.fsid, self.ino)
    }

    pub fn parse(text: &str) -> Option<Ident> {
        let mut parts = text.split(':');
        let fsid = u64::from_str_radix(parts.next()?, 16).ok()?;
        let ino = parts.next()?.parse().ok()?;
        let born = match parts.next()? {
            "-" => None,
            stamp => {
                let (secs, nanos) = stamp.split_once('.')?;
                Some((secs.parse().ok()?, nanos.parse().ok()?))
            }
        };
        parts.next().is_none().then_some(Ident { fsid, ino, born })
    }
}

/// Where a folder open on `fd` is now, as the kernel has it.
pub fn path_of(fd: RawFd) -> Option<PathBuf> {
    std::fs::read_link(format!("/proc/self/fd/{fd}"))
        .ok()
        .filter(|path| path.is_absolute())
}

/// The nearest folder above `path` that is there, and the folders to look in from it: that one, then the top of the
/// home it is in (`homes`) or else of its filesystem.
pub fn starts(path: &Path, homes: &[PathBuf]) -> Vec<PathBuf> {
    let Some(near) = path.ancestors().skip(1).find(|above| open_dir(above).is_ok()) else {
        return vec![];
    };
    let near = near.to_path_buf();
    let top = homes
        .iter()
        .filter(|home| home.as_os_str() != "/" && near.starts_with(home))
        .max_by_key(|home| home.as_os_str().len())
        .cloned()
        .unwrap_or_else(|| mount_top(&near));
    if top == near {
        vec![near]
    } else {
        vec![near, top]
    }
}

/// The highest folder above `path` still on its filesystem.
fn mount_top(path: &Path) -> PathBuf {
    let dev = |at: &Path| {
        open_dir(at).ok().and_then(|fd| {
            let mut st: libc::stat = unsafe { std::mem::zeroed() };
            check(unsafe { libc::fstat(fd.as_raw_fd(), &mut st) })
                .ok()
                .map(|_| st.st_dev)
        })
    };
    let Some(own) = dev(path) else {
        return path.to_path_buf();
    };
    let mut top = path.to_path_buf();
    for above in path.ancestors().skip(1) {
        if dev(above) != Some(own) {
            break;
        }
        top = above.to_path_buf();
    }
    top
}

/// The folder `ident` is, looked for beneath each of `starts` in turn, nearest folders first, on its own filesystem and
/// through no link, until `deadline`: where it is now, opened. None where it was not found in that time.
pub fn find(ident: &Ident, starts: &[PathBuf], deadline: Instant) -> Option<(PathBuf, OwnedFd)> {
    let mut listed = 0;
    let mut done: Vec<PathBuf> = Vec::new();
    for start in starts {
        let Ok(top) = open_dir(start) else { continue };
        if fsid_of(top.as_raw_fd()).ok() != Some(ident.fsid) {
            continue;
        }
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        if check(unsafe { libc::fstat(top.as_raw_fd(), &mut st) }).is_err() {
            continue;
        }
        let dev = st.st_dev;
        let mut queue = VecDeque::from([start.clone()]);
        while let Some(folder) = queue.pop_front() {
            if Instant::now() >= deadline || listed >= MOST_FOLDERS {
                return None;
            }
            listed += 1;
            let Ok(dir) = open_dir(&folder) else { continue };
            let Ok(names) = entries(dir.as_raw_fd()) else { continue };
            for name in names {
                let Ok(seen) = stat_at(dir.as_raw_fd(), &name) else {
                    continue;
                };
                if !is_dir(&seen) || seen.st_dev != dev {
                    continue;
                }
                let child = folder.join(OsStr::from_bytes(&name));
                if seen.st_ino == ident.ino {
                    if let Ok(fd) = open_at(dir.as_raw_fd(), &name) {
                        if Ident::of(fd.as_raw_fd()).is_ok_and(|now| ident.is(&now)) {
                            let at = path_of(fd.as_raw_fd()).unwrap_or(child);
                            return Some((at, fd));
                        }
                    }
                }
                if !done.contains(&child) {
                    queue.push_back(child);
                }
            }
        }
        done.push(start.clone());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_identity_reads_back_as_written_and_a_birth_said_on_one_side_only_is_another() {
        let ident = Ident {
            fsid: 0xdead_beef_0000_0001,
            ino: 1234567,
            born: Some((1_765_000_000, 5)),
        };
        assert_eq!(ident.render(), "deadbeef00000001:1234567:1765000000.000000005");
        assert_eq!(Ident::parse(&ident.render()), Some(ident));
        let unknown = Ident { born: None, ..ident };
        assert_eq!(Ident::parse("deadbeef00000001:1234567:-"), Some(unknown));
        assert!(!ident.is(&unknown) && !unknown.is(&ident));
        assert!(unknown.is(&unknown));
        assert!(!ident.is(&Ident {
            born: Some((1_765_000_001, 5)),
            ..ident
        }));
        assert!(!ident.is(&Ident { ino: 1, ..ident }));
        assert!(!ident.is(&Ident { fsid: 1, ..ident }));
        for bad in ["", "x:1:-", "1:x:-", "1:1", "1:1:1", "1:1:-:1"] {
            assert_eq!(Ident::parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_folder_renamed_is_found_by_what_it_is_and_one_made_in_its_place_is_not_it() {
        let base = Path::new("/tmp").join(format!("nr-ident-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("a/project/src")).unwrap();
        let ident = Ident::of(open_dir(&base.join("a/project")).unwrap().as_raw_fd()).unwrap();
        std::fs::create_dir_all(base.join("b/deeper")).unwrap();
        std::fs::rename(base.join("a/project"), base.join("b/deeper/project-2026")).unwrap();
        std::fs::create_dir(base.join("a/project")).unwrap();
        let in_place = Ident::of(open_dir(&base.join("a/project")).unwrap().as_raw_fd()).unwrap();
        assert!(!ident.is(&in_place), "a folder made in its place is another");
        let starts = starts(&base.join("gone/project"), std::slice::from_ref(&base));
        assert_eq!(starts, vec![base.clone()]);
        let deadline = Instant::now() + LOOKING;
        let (at, _) = find(&ident, &[base.join("a"), base.clone()], deadline).unwrap();
        assert_eq!(at, base.join("b/deeper/project-2026"));
        // Nothing found past its time.
        assert!(find(&ident, std::slice::from_ref(&base), Instant::now()).is_none());
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn a_filesystem_with_no_id_of_its_own_is_known_by_its_mount_never_by_zero() {
        let mountinfo = "22 1 0:21 / / rw - ext4 /dev/sda1 rw\n\
                         41 22 0:45 / /mnt/nas rw - fuse.sshfs nas:/export rw\n\
                         42 22 0:46 / /mnt/other rw - fuse.sshfs other:/export rw\n";
        let nas = mount_id(mountinfo, libc::makedev(0, 45));
        let other = mount_id(mountinfo, libc::makedev(0, 46));
        assert_ne!(nas, 0);
        assert_ne!(nas, other, "another share is another filesystem");
        assert_eq!(nas, mount_id(mountinfo, libc::makedev(0, 45)));
    }
}
