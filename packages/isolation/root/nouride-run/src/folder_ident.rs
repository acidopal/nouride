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
    /// The drive it is on (`drive_of`), as a hash: its filesystem's UUID for a block device, else its type and source.
    /// A vfat, exFAT or XFS drive plugged back in as another device, or an NFS share mounted again, has another fsid and
    /// the same drive. None where the mount table did not say.
    pub drive: Option<u64>,
    /// When the grant was made, in seconds; None for an identity looked at now, or one of a folder of keys.
    pub granted: Option<i64>,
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

/// The block devices with a filesystem UUID, by their real path: `/dev/disk/by-uuid`, read in `/dev`, never a mount.
fn uuids() -> Vec<(PathBuf, String)> {
    std::fs::read_dir("/dev/disk/by-uuid")
        .map(|names| {
            names
                .flatten()
                .filter_map(|entry| {
                    let device = std::fs::canonicalize(entry.path()).ok()?;
                    Some((device, entry.file_name().to_string_lossy().into_owned()))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// A mount table line's drive, as a hash: `uuid <UUID>` where its source is a block device with one, else `src <type>
/// <source>`. Read from the table's text alone.
fn drive_in(line: &str, uuids: &[(PathBuf, String)]) -> Option<u64> {
    let mut after = line.split(" - ").nth(1)?.split(' ');
    let (kind, source) = (after.next()?, after.next()?);
    let device = source
        .starts_with("/dev/")
        .then(|| std::fs::canonicalize(source).ok())
        .flatten();
    let key = match device.and_then(|device| uuids.iter().find(|(at, _)| *at == device).map(|(_, uuid)| uuid.clone())) {
        Some(uuid) => format!("uuid {uuid}"),
        None => format!("src {kind} {source}"),
    };
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in key.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    Some(hash | (1 << 63))
}

/// The drive the filesystem of device `dev` is, from `mountinfo` (`drive_in`).
pub fn drive_of(mountinfo: &str, dev: libc::dev_t) -> Option<u64> {
    let wanted = format!("{}:{}", libc::major(dev), libc::minor(dev));
    let line = mountinfo
        .lines()
        .find(|line| line.split(' ').nth(2) == Some(wanted.as_str()))?;
    drive_in(line, &uuids())
}

/// Whether `drive` is mounted now: decided from the text of the mount table, no mount point opened, so a share that does
/// not answer holds nothing here (the helper's lock was held while every mount point was opened). An identity with no
/// drive said cannot be told offline: it is not.
pub fn mounted(ident: &Ident) -> bool {
    let Some(drive) = ident.drive else { return true };
    let mountinfo = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    let uuids = uuids();
    mountinfo.lines().any(|line| drive_in(line, &uuids) == Some(drive))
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
    /// What is open on `fd`, and the drive it is on.
    pub fn of(fd: RawFd) -> io::Result<Ident> {
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        check(unsafe { libc::fstat(fd, &mut st) })?;
        let mountinfo = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
        Ok(Ident {
            fsid: fsid_of(fd)?,
            ino: st.st_ino,
            born: born_at(fd, b""),
            drive: drive_of(&mountinfo, st.st_dev),
            granted: None,
        })
    }

    /// Whether `now` is this folder, as recorded: its inode, on the same filesystem, with its birth.
    /// - Same filesystem: the same fsid, or the same drive with a birth that matches (inodes alone are too weak across
    ///   two mounts).
    /// - A birth said on one side only: a kernel that began or stopped saying births. Taken as this folder on the same
    ///   fsid, where a birth now is before the grant (one born after it was made after it, under an inode given out
    ///   again); with no birth now, by the fsid and the inode. Told apart before, such a folder was asked for while it
    ///   stood where it was, and `--gone` left the agent's entries on it.
    pub fn is(&self, now: &Ident) -> bool {
        if self.ino != now.ino {
            return false;
        }
        let same_drive = self.drive.is_some() && self.drive == now.drive;
        match (self.born, now.born) {
            (Some(was), Some(is)) => was == is && (self.fsid == now.fsid || same_drive),
            (None, None) => self.fsid == now.fsid,
            (None, Some((secs, _))) => self.fsid == now.fsid && self.granted.is_some_and(|at| secs <= at),
            (Some(_), None) => self.fsid == now.fsid,
        }
    }

    /// The identity a grant keeps: this, with the drive and when it was granted.
    pub fn granted_at(self, at: i64) -> Ident {
        Ident {
            granted: Some(at),
            ..self
        }
    }

    /// `<fsid in hex>:<inode>:<seconds>.<nanoseconds>`, `-` for no birth time, then `:<drive in hex>:<granted>`, `-` for
    /// either not said.
    pub fn render(&self) -> String {
        let born = self
            .born
            .map_or("-".to_string(), |(secs, nanos)| format!("{secs}.{nanos:09}"));
        let drive = self.drive.map_or("-".to_string(), |drive| format!("{drive:x}"));
        let granted = self.granted.map_or("-".to_string(), |at| at.to_string());
        format!("{:x}:{}:{born}:{drive}:{granted}", self.fsid, self.ino)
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
        // Written by this release before the drive and the time were kept: three parts, both not said.
        let (drive, granted) = match (parts.next(), parts.next()) {
            (None, None) => (None, None),
            (Some(drive), Some(granted)) => (
                if drive == "-" {
                    None
                } else {
                    Some(u64::from_str_radix(drive, 16).ok()?)
                },
                if granted == "-" {
                    None
                } else {
                    Some(granted.parse().ok()?)
                },
            ),
            _ => return None,
        };
        parts.next().is_none().then_some(Ident {
            fsid,
            ino,
            born,
            drive,
            granted,
        })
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
        let on = Ident::of(top.as_raw_fd()).ok();
        if !on.is_some_and(|on| on.fsid == ident.fsid || (ident.drive.is_some() && on.drive == ident.drive)) {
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
    fn an_identity_reads_back_as_written_and_is_told_by_its_inode_filesystem_and_birth() {
        let ident = Ident {
            fsid: 0xdead_beef_0000_0001,
            ino: 1234567,
            born: Some((1_765_000_000, 5)),
            drive: Some(0x8000_0000_0000_00ab),
            granted: Some(1_765_000_100),
        };
        assert_eq!(
            ident.render(),
            "deadbeef00000001:1234567:1765000000.000000005:80000000000000ab:1765000100"
        );
        assert_eq!(Ident::parse(&ident.render()), Some(ident));
        // One written before the drive and the time were kept reads with neither.
        let old = Ident {
            drive: None,
            granted: None,
            born: None,
            ..ident
        };
        assert_eq!(Ident::parse("deadbeef00000001:1234567:-"), Some(old));
        assert!(!ident.is(&Ident {
            born: Some((1_765_000_001, 5)),
            ..ident
        }));
        assert!(!ident.is(&Ident { ino: 1, ..ident }));
        assert!(!ident.is(&Ident {
            fsid: 1,
            drive: Some(1),
            ..ident
        }));
        for bad in [
            "",
            "x:1:-",
            "1:x:-",
            "1:1",
            "1:1:1",
            "1:1:-:1",
            "1:1:-:x:-",
            "1:1:-:-:x",
            "1:1:-:-:-:-",
        ] {
            assert_eq!(Ident::parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_same_drive_under_another_fsid_is_the_folder_where_its_birth_matches() {
        // A vfat, exFAT or XFS drive plugged back in as another device has another fsid; an NFS share mounted again too.
        let was = Ident {
            fsid: 1,
            ino: 77,
            born: Some((1_765_000_000, 9)),
            drive: Some(0xd1),
            granted: Some(1_765_000_500),
        };
        assert!(was.is(&Ident {
            fsid: 2,
            granted: None,
            ..was
        }));
        // Not with no birth to match on both sides: an inode alone across two mounts is too weak.
        let no_birth = Ident { born: None, ..was };
        assert!(!no_birth.is(&Ident { fsid: 2, ..no_birth }));
        // Nor on another drive.
        assert!(!was.is(&Ident {
            fsid: 2,
            drive: Some(0xd2),
            ..was
        }));
    }

    #[test]
    fn a_birth_the_kernel_began_or_stopped_saying_is_still_the_folder_on_its_fsid() {
        // Recorded with none, a birth now before the grant is the folder; one after the grant was made since, in its place.
        let recorded = Ident {
            fsid: 5,
            ino: 9,
            born: None,
            drive: None,
            granted: Some(2_000),
        };
        assert!(recorded.is(&Ident {
            born: Some((1_500, 0)),
            granted: None,
            ..recorded
        }));
        assert!(!recorded.is(&Ident {
            born: Some((2_001, 0)),
            granted: None,
            ..recorded
        }));
        // With no grant time kept, a birth now cannot be placed: not the folder.
        assert!(!Ident {
            granted: None,
            ..recorded
        }
        .is(&Ident {
            born: Some((1_500, 0)),
            ..recorded
        }));
        // Recorded with a birth, none said now: the fsid and the inode.
        let born = Ident {
            born: Some((1_500, 3)),
            ..recorded
        };
        assert!(born.is(&Ident {
            born: None,
            granted: None,
            ..born
        }));
        assert!(!born.is(&Ident {
            born: None,
            fsid: 6,
            ..born
        }));
    }

    #[test]
    fn a_drive_is_its_uuid_where_its_device_has_one_and_else_its_type_and_source() {
        let table = "22 1 8:1 / / rw - ext4 /dev/nonexistent-sda1 rw\n35 22 0:40 / /mnt/nas rw - nfs4 nas:/share rw\n36 22 0:41 / /mnt/b rw - tmpfs nrdrive rw\n";
        let nas = drive_of(table, libc::makedev(0, 40));
        let again = drive_of(&table.replace("0:40", "0:51"), libc::makedev(0, 51));
        // Mounted again under another device number: the same drive.
        assert!(nas.is_some() && nas == again);
        assert_ne!(nas, drive_of(table, libc::makedev(0, 41)));
        assert_eq!(drive_of(table, libc::makedev(9, 9)), None);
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
