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

/// The block devices with a filesystem UUID, by their device number: `/dev/disk/by-uuid`, udev's links in `/dev`, never
/// a mount.
fn uuids() -> Vec<(u64, String)> {
    use std::os::unix::fs::{FileTypeExt, MetadataExt};
    std::fs::read_dir("/dev/disk/by-uuid")
        .map(|names| {
            names
                .flatten()
                .filter_map(|entry| {
                    let device = std::fs::metadata(entry.path()).ok()?;
                    device
                        .file_type()
                        .is_block_device()
                        .then(|| (device.rdev(), entry.file_name().to_string_lossy().into_owned()))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// A mount table line's drive, as a hash: `uuid <UUID>` where its source is a block device with one, else `src <type>
/// <source>`. Read from the table's text alone.
fn drive_in(line: &str, uuids: &[(u64, String)]) -> Option<u64> {
    use std::os::unix::fs::{FileTypeExt, MetadataExt};
    let own = line.split(' ').nth(2).and_then(|numbers| {
        let (major, minor) = numbers.split_once(':')?;
        Some(libc::makedev(major.parse().ok()?, minor.parse().ok()?))
    });
    let mut after = line.split(" - ").nth(1)?.split(' ');
    let (kind, source) = (after.next()?, after.next()?);
    // The device by its number, never by resolving the source: a FUSE source is whatever its mounter named it, a link
    // in /dev/shm or a path climbing out of /dev. The line's own device first; then the source where it is itself a
    // block device node under /dev, looked at without following it (a btrfs subvolume's device is in no line).
    let named = (source.starts_with("/dev/") && !source.split('/').any(|part| part == ".."))
        .then(|| std::fs::symlink_metadata(source).ok())
        .flatten()
        .filter(|node| node.file_type().is_block_device())
        .map(|node| node.rdev());
    let uuid = [own, named]
        .into_iter()
        .flatten()
        .find_map(|device| uuids.iter().find(|(at, _)| *at == device).map(|(_, uuid)| uuid.clone()));
    let key = match uuid {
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

/// The drive a folder is on, from `mountinfo` (`drive_in`): the line of its mount (`statx`'s mount id, the table's first
/// field), else the line of its device. A btrfs subvolume's device is in no line of the table: found by its device
/// alone, its drive was never known and an unplugged one read as moved.
pub fn drive_of(mountinfo: &str, mount: Option<u64>, dev: libc::dev_t) -> Option<u64> {
    let wanted = format!("{}:{}", libc::major(dev), libc::minor(dev));
    let by_mount = mount.and_then(|id| {
        let id = id.to_string();
        mountinfo
            .lines()
            .find(|line| line.split(' ').next() == Some(id.as_str()))
    });
    let line = by_mount.or_else(|| {
        mountinfo
            .lines()
            .find(|line| line.split(' ').nth(2) == Some(wanted.as_str()))
    })?;
    drive_in(line, &uuids())
}

/// A mount point as the table writes it, its escapes (`\040` for a space) read.
fn mount_path(field: &str) -> PathBuf {
    let bytes = field.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let octal = bytes
            .get(at + 1..at + 4)
            .filter(|digits| digits.iter().all(|d| (b'0'..=b'7').contains(d)));
        match (bytes[at], octal) {
            (b'\\', Some(digits)) => {
                out.push(digits.iter().fold(0u8, |n, d| n.wrapping_mul(8) + (d - b'0')));
                at += 4;
            }
            (byte, _) => {
                out.push(byte);
                at += 1;
            }
        }
    }
    PathBuf::from(OsStr::from_bytes(&out))
}

/// Every mount point in the mount table's text: what a walk does not step into, so one that hangs is never touched.
pub fn mount_points() -> std::collections::HashSet<PathBuf> {
    std::fs::read_to_string("/proc/self/mountinfo")
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.split(' ').nth(4).map(mount_path))
        .collect()
}

/// Where `drive` is mounted now other than above `was` (where it still is, and is looked in already): a drive mounted
/// somewhere else than it was is looked in there too. The disk `/` is on is never searched whole for it.
pub fn drive_mounts(drive: Option<u64>, was: &Path) -> Vec<PathBuf> {
    let Some(drive) = drive else { return vec![] };
    let uuids = uuids();
    std::fs::read_to_string("/proc/self/mountinfo")
        .unwrap_or_default()
        .lines()
        .filter(|line| drive_in(line, &uuids) == Some(drive))
        .filter_map(|line| line.split(' ').nth(4).map(mount_path))
        .filter(|mount| !was.starts_with(mount))
        .collect()
}

/// Whether `path` answers within `within`: opened and looked at in a thread of its own, so a drive that does not answer
/// leaves that thread waiting, never the helper's lock. Each connection is a process of its own (`Accept=yes`), and this
/// is asked after it has entered the namespace it decides in.
pub fn answers(path: &Path, within: Duration) -> bool {
    let path = path.to_path_buf();
    done_within(within, move || drop(open_dir(&path)))
}

/// Whether `work`, run in a thread of its own, ends within `within`.
fn done_within(within: Duration, work: impl FnOnce() + Send + 'static) -> bool {
    let (said, heard) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        work();
        let _ = said.send(());
    });
    heard.recv_timeout(within).is_ok()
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

/// The id of the mount `fd` is on (`statx`'s `STATX_MNT_ID`); None where the kernel does not say.
fn mount_of(fd: RawFd) -> Option<u64> {
    let mut sx: libc::statx = unsafe { std::mem::zeroed() };
    let rc = unsafe { libc::statx(fd, c"".as_ptr(), libc::AT_EMPTY_PATH, libc::STATX_MNT_ID, &mut sx) };
    (rc == 0 && sx.stx_mask & libc::STATX_MNT_ID != 0).then_some(sx.stx_mnt_id)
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
            drive: drive_of(&mountinfo, mount_of(fd), st.st_dev),
            granted: None,
        })
    }

    /// The same folder as `other` by what it is (filesystem, inode, birth), whatever else either says: a folder of keys
    /// seen again on a later walk is one line, not another.
    pub fn same(&self, other: &Ident) -> bool {
        (self.fsid, self.ino, self.born) == (other.fsid, other.ino, other.born)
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
    let mut mounts = mount_points();
    mounts.retain(|mount| starts.iter().any(|start| mount != start && mount.starts_with(start)));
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
                let child = folder.join(OsStr::from_bytes(&name));
                // Another filesystem, left before it is looked at: a share mounted there that does not answer would
                // hold this search, and the helper's lock with it.
                if mounts.contains(&child) {
                    continue;
                }
                let Ok(seen) = stat_at(dir.as_raw_fd(), &name) else {
                    continue;
                };
                if !is_dir(&seen) || seen.st_dev != dev {
                    continue;
                }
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
        let nas = drive_of(table, None, libc::makedev(0, 40));
        let again = drive_of(&table.replace("0:40", "0:51"), None, libc::makedev(0, 51));
        // Mounted again under another device number: the same drive.
        assert!(nas.is_some() && nas == again);
        assert_ne!(nas, drive_of(table, None, libc::makedev(0, 41)));
        assert_eq!(drive_of(table, None, libc::makedev(9, 9)), None);
    }

    #[test]
    fn a_folder_whose_device_is_in_no_line_is_on_the_drive_of_its_mount() {
        // A btrfs subvolume: its own device (0:77) in no line, its mount (36) on the share's line.
        let table =
            "22 1 8:1 / / rw - ext4 /dev/nonexistent-sda1 rw\n36 22 0:40 /@home /home rw - btrfs nas:/pool rw\n";
        let home = drive_of(table, Some(36), libc::makedev(0, 77));
        assert!(home.is_some());
        assert_eq!(home, drive_of(table, None, libc::makedev(0, 40)));
        assert_eq!(drive_of(table, None, libc::makedev(0, 77)), None);
        // A mount id the table does not hold: its device's line, as without one.
        assert_eq!(drive_of(table, Some(99), libc::makedev(0, 40)), home);
    }

    #[test]
    fn a_source_that_climbs_out_of_dev_is_not_followed() {
        let line = "40 22 0:60 / /mnt/f rw - fuse.x /dev/../tmp rw";
        // Its type and source, as any share's; never a device's path resolved through where it names.
        assert_eq!(drive_in(line, &[(0, "u-1".into())]), drive_in(line, &[]));
        // A line's own device with a UUID is that UUID's drive.
        let disk = "41 22 8:1 / /mnt/d rw - ext4 /dev/whatever rw";
        assert_ne!(
            drive_in(disk, &[(libc::makedev(8, 1), "u-2".into())]),
            drive_in(disk, &[])
        );
        // A source that is a link to a block device node is never followed; the node itself is read (as root alone,
        // who may make one).
        if unsafe { libc::geteuid() } == 0 {
            let at = format!("/dev/shm/nr-node-{}", std::process::id());
            let node = std::ffi::CString::new(format!("{at}-blk")).unwrap();
            assert_eq!(
                unsafe { libc::mknod(node.as_ptr(), libc::S_IFBLK | 0o600, libc::makedev(7, 99)) },
                0
            );
            std::os::unix::fs::symlink(format!("{at}-blk"), format!("{at}-link")).unwrap();
            let uuids = [(libc::makedev(7, 99), "u-3".to_string())];
            let linked = format!("42 22 0:61 / /mnt/l rw - fuse.x {at}-link rw");
            let itself = format!("43 22 0:62 / /mnt/n rw - btrfs {at}-blk rw");
            let followed = drive_in(&linked, &uuids) != drive_in(&linked, &[]);
            let read = drive_in(&itself, &uuids) != drive_in(&itself, &[]);
            let _ = std::fs::remove_file(format!("{at}-link"));
            let _ = std::fs::remove_file(format!("{at}-blk"));
            assert!(!followed && read, "followed {followed}, read {read}");
        }
    }

    #[test]
    fn a_folder_that_does_not_answer_is_waited_for_a_few_seconds_at_most() {
        let started = Instant::now();
        assert!(!done_within(Duration::from_millis(200), || std::thread::sleep(
            Duration::from_secs(5)
        )));
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(done_within(Duration::from_secs(2), || {}));
        assert!(answers(Path::new("/nonexistent/nr-answers"), Duration::from_secs(2)));
    }

    #[test]
    fn a_mount_point_is_read_with_its_escapes() {
        assert_eq!(mount_path("/mnt/my\\040disk"), PathBuf::from("/mnt/my disk"));
        assert_eq!(mount_path("/a\\134b"), PathBuf::from("/a\\b"));
        assert_eq!(mount_path("/plain"), PathBuf::from("/plain"));
    }

    #[test]
    fn the_same_folder_of_keys_is_one_line_whatever_else_is_said() {
        let seen = Ident {
            fsid: 5,
            ino: 9,
            born: Some((10, 0)),
            drive: Some(3),
            granted: Some(100),
        };
        assert!(seen.same(&Ident {
            drive: None,
            granted: Some(200),
            ..seen
        }));
        assert!(!seen.same(&Ident {
            born: Some((11, 0)),
            ..seen
        }));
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
