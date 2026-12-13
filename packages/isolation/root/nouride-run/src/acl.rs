//! POSIX ACLs as the kernel keeps them, in `system.posix_acl_access` and `system.posix_acl_default`: read, changed for
//! one user, and written back on a descriptor (`folders.rs`). By hand, since libc is the only dependency; the format is
//! the kernel's own and small: a version, then (tag, permissions, id) entries in a fixed order.
//!
//! One rule holds every change here: only the named user's rights change. Adding an entry means widening the mask, and
//! the mask limits every named entry and the owning group, so each of those is first narrowed to what the mask let it
//! have. What anyone else could do before, they can do after, no more and no less.

use crate::fsafe::check;
use std::ffi::CStr;
use std::io;
use std::os::fd::RawFd;

pub const ACCESS: &CStr = c"system.posix_acl_access";
pub const DEFAULT: &CStr = c"system.posix_acl_default";

const VERSION: u32 = 2;
const USER_OBJ: u16 = 0x01;
const USER: u16 = 0x02;
const GROUP_OBJ: u16 = 0x04;
const GROUP: u16 = 0x08;
const MASK: u16 = 0x10;
const OTHER: u16 = 0x20;
const UNDEFINED: u32 = u32::MAX;
/// More entries than any ACL a person keeps; a longer one is not this helper's to rewrite.
const MAX_ENTRIES: usize = 1024;

pub const R: u16 = 4;
pub const W: u16 = 2;
pub const X: u16 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Entry {
    tag: u16,
    perm: u16,
    id: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Acl(Vec<Entry>);

impl Acl {
    /// The three entries a mode stands for: what a file without an ACL has.
    pub fn from_mode(mode: u32) -> Acl {
        let bits = |shift: u32| ((mode >> shift) & 7) as u16;
        Acl(vec![
            Entry {
                tag: USER_OBJ,
                perm: bits(6),
                id: UNDEFINED,
            },
            Entry {
                tag: GROUP_OBJ,
                perm: bits(3),
                id: UNDEFINED,
            },
            Entry {
                tag: OTHER,
                perm: bits(0),
                id: UNDEFINED,
            },
        ])
    }

    /// The kernel's bytes read, or None for what is not an ACL of its version.
    pub fn parse(bytes: &[u8]) -> Option<Acl> {
        if bytes.len() < 4 || !(bytes.len() - 4).is_multiple_of(8) || (bytes.len() - 4) / 8 > MAX_ENTRIES {
            return None;
        }
        if u32::from_le_bytes(bytes[0..4].try_into().ok()?) != VERSION {
            return None;
        }
        let entries = bytes[4..]
            .as_chunks::<8>()
            .0
            .iter()
            .map(|chunk| Entry {
                tag: u16::from_le_bytes([chunk[0], chunk[1]]),
                perm: u16::from_le_bytes([chunk[2], chunk[3]]),
                id: u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]),
            })
            .collect();
        Some(Acl(entries))
    }

    /// The kernel's bytes, in the order it requires: by tag, then by id.
    pub fn encode(&self) -> Vec<u8> {
        let mut entries = self.0.clone();
        entries.sort_by_key(|entry| (entry.tag, if matches!(entry.tag, USER | GROUP) { entry.id } else { 0 }));
        let mut out = VERSION.to_le_bytes().to_vec();
        for entry in entries {
            out.extend_from_slice(&entry.tag.to_le_bytes());
            out.extend_from_slice(&entry.perm.to_le_bytes());
            out.extend_from_slice(&entry.id.to_le_bytes());
        }
        out
    }

    fn of(&self, tag: u16) -> Option<u16> {
        self.0.iter().find(|entry| entry.tag == tag).map(|entry| entry.perm)
    }

    fn masked(tag: u16) -> bool {
        matches!(tag, USER | GROUP | GROUP_OBJ)
    }

    /// `uid`'s own entry, where it has one.
    pub fn user(&self, uid: u32) -> Option<u16> {
        self.0
            .iter()
            .find(|entry| entry.tag == USER && entry.id == uid)
            .map(|entry| entry.perm)
    }

    /// Whether it names any user or group: a default ACL with none left is taken off whole.
    pub fn names_anyone(&self) -> bool {
        self.0.iter().any(|entry| matches!(entry.tag, USER | GROUP))
    }

    /// The owner's, the owning group's as the mask lets it be, and others': what a new default ACL starts from, as
    /// `setfacl` starts one from the folder's own.
    pub fn base(&self) -> Acl {
        let group = self.of(GROUP_OBJ).unwrap_or(0) & self.of(MASK).unwrap_or(7);
        Acl(vec![
            Entry {
                tag: USER_OBJ,
                perm: self.of(USER_OBJ).unwrap_or(0),
                id: UNDEFINED,
            },
            Entry {
                tag: GROUP_OBJ,
                perm: group,
                id: UNDEFINED,
            },
            Entry {
                tag: OTHER,
                perm: self.of(OTHER).unwrap_or(0),
                id: UNDEFINED,
            },
        ])
    }

    /// The owning group's and others' entries held to what `umask` lets a new file have: a default ACL's base, so a file
    /// made under it is no more open than the system's umask would leave it.
    pub fn under_umask(&self, umask: u32) -> Acl {
        let group = ((!umask >> 3) & 7) as u16;
        let other = (!umask & 7) as u16;
        Acl(self
            .0
            .iter()
            .map(|entry| match entry.tag {
                GROUP_OBJ => Entry {
                    perm: entry.perm & group,
                    ..*entry
                },
                OTHER => Entry {
                    perm: entry.perm & other,
                    ..*entry
                },
                _ => *entry,
            })
            .collect())
    }

    /// The access ACL a file made with `mode` gets under this default ACL, as the kernel makes it: the owner's and
    /// others' entries held to the mode's bits, and the mask (the owning group's entry where there is no mask) to its
    /// group bits.
    pub fn created(&self, mode: u32) -> Acl {
        let bits = |shift: u32| ((mode >> shift) & 7) as u16;
        let masked = self.of(MASK).is_some();
        Acl(self
            .0
            .iter()
            .map(|entry| match entry.tag {
                USER_OBJ => Entry {
                    perm: entry.perm & bits(6),
                    ..*entry
                },
                OTHER => Entry {
                    perm: entry.perm & bits(0),
                    ..*entry
                },
                MASK => Entry {
                    perm: entry.perm & bits(3),
                    ..*entry
                },
                GROUP_OBJ if !masked => Entry {
                    perm: entry.perm & bits(3),
                    ..*entry
                },
                _ => *entry,
            })
            .collect())
    }

    /// The mode bits the owner, the owning group and others are left with where the ACL goes: `base`'s, so the
    /// owning group keeps what the mask let it have, not the mask.
    pub fn base_mode(&self) -> u32 {
        let base = self.base();
        let of = |tag: u16| u32::from(base.of(tag).unwrap_or(0));
        (of(USER_OBJ) << 6) | (of(GROUP_OBJ) << 3) | of(OTHER)
    }

    /// Neither the owning group nor others write; the mask and every named entry as they were.
    pub fn without_group_writing(&self) -> Acl {
        Acl(self
            .0
            .iter()
            .map(|entry| match entry.tag {
                GROUP_OBJ | OTHER => Entry {
                    perm: entry.perm & !W,
                    ..*entry
                },
                _ => *entry,
            })
            .collect())
    }

    /// `uid` given exactly `perm`, everyone else's rights as they were: each masked entry narrowed to what the old mask
    /// let it have, then the mask made what they and `uid` need.
    pub fn with_user(&self, uid: u32, perm: u16) -> Acl {
        let old_mask = self.of(MASK);
        let mut entries: Vec<Entry> = self
            .0
            .iter()
            .filter(|entry| entry.tag != MASK && !(entry.tag == USER && entry.id == uid))
            .map(|entry| match old_mask {
                Some(mask) if Acl::masked(entry.tag) => Entry {
                    perm: entry.perm & mask,
                    ..*entry
                },
                _ => *entry,
            })
            .collect();
        entries.push(Entry {
            tag: USER,
            perm: perm & 7,
            id: uid,
        });
        let mask = entries
            .iter()
            .filter(|entry| Acl::masked(entry.tag))
            .fold(0, |all, entry| all | entry.perm);
        entries.push(Entry {
            tag: MASK,
            perm: mask,
            id: UNDEFINED,
        });
        Acl(entries)
    }

    /// Without `uid`'s entry. The mask shrinks to what is left needs and never grows; with nobody named left it goes,
    /// and the owning group's entry is then the mode's group bits, which are what the group could do before.
    pub fn without_user(&self, uid: u32) -> Acl {
        let old_mask = self.of(MASK);
        let mut entries: Vec<Entry> = self
            .0
            .iter()
            .filter(|entry| entry.tag != MASK && !(entry.tag == USER && entry.id == uid))
            .copied()
            .collect();
        if entries.iter().any(|entry| matches!(entry.tag, USER | GROUP)) {
            let needed = entries
                .iter()
                .filter(|entry| Acl::masked(entry.tag))
                .fold(0, |all, entry| all | entry.perm);
            entries.push(Entry {
                tag: MASK,
                perm: needed & old_mask.unwrap_or(7),
                id: UNDEFINED,
            });
        } else if let Some(mask) = old_mask {
            for entry in entries.iter_mut().filter(|entry| entry.tag == GROUP_OBJ) {
                entry.perm &= mask;
            }
        }
        Acl(entries)
    }

    /// Whether a user with these ids may `want` (`R`, `W`, `X`), as the kernel decides it: the owner by the owner's bits;
    /// a named user by its entry and the mask; then the group class, where any matching group entry that allows it
    /// does and a match that does not denies; then others.
    pub fn allows(&self, owner: u32, group: u32, uid: u32, gids: &[u32], want: u16) -> bool {
        if uid == owner {
            return self.of(USER_OBJ).unwrap_or(0) & want == want;
        }
        let mask = self.of(MASK).unwrap_or(7);
        if let Some(perm) = self.user(uid) {
            return perm & mask & want == want;
        }
        let mut matched = false;
        for entry in &self.0 {
            let member =
                (entry.tag == GROUP_OBJ && gids.contains(&group)) || (entry.tag == GROUP && gids.contains(&entry.id));
            if member {
                matched = true;
                if entry.perm & mask & want == want {
                    return true;
                }
            }
        }
        !matched && self.of(OTHER).unwrap_or(0) & want == want
    }
}

/// The ACL on an open file: `kind`'s, or None where it has none (ENODATA). An error for a filesystem that keeps none.
pub fn read(fd: RawFd, kind: &CStr) -> io::Result<Option<Acl>> {
    let mut buf = vec![0u8; 4 + 8 * MAX_ENTRIES];
    let got = unsafe { libc::fgetxattr(fd, kind.as_ptr(), buf.as_mut_ptr().cast(), buf.len()) };
    if got < 0 {
        let err = io::Error::last_os_error();
        return if err.raw_os_error() == Some(libc::ENODATA) {
            Ok(None)
        } else {
            Err(err)
        };
    }
    buf.truncate(got as usize);
    Acl::parse(&buf)
        .map(Some)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "an ACL this helper does not read"))
}

/// `acl` written as `kind` on an open file. The kernel checks it whole, and sets the mode's group bits to its mask.
pub fn write(fd: RawFd, kind: &CStr, acl: &Acl) -> io::Result<()> {
    let bytes = acl.encode();
    check(unsafe { libc::fsetxattr(fd, kind.as_ptr(), bytes.as_ptr().cast(), bytes.len(), 0) }).map(|_| ())
}

/// The default ACL taken off a folder.
pub fn remove_default(fd: RawFd) -> io::Result<()> {
    remove(fd, DEFAULT)
}

/// `kind`'s ACL taken off an open file: none left of it is not an error.
pub fn remove(fd: RawFd, kind: &CStr) -> io::Result<()> {
    match check(unsafe { libc::fremovexattr(fd, kind.as_ptr()) }) {
        Err(err) if err.raw_os_error() == Some(libc::ENODATA) => Ok(()),
        other => other.map(|_| ()),
    }
}

/// Whether the filesystem an open file is on keeps ACLs: asked by reading one, which says EOPNOTSUPP where it does not.
pub fn kept_on(fd: RawFd) -> bool {
    !matches!(read(fd, ACCESS), Err(err) if err.raw_os_error() == Some(libc::EOPNOTSUPP))
}

/// The access ACL an open file has: its own, or the one its mode stands for.
pub fn access_of(fd: RawFd, mode: u32) -> io::Result<Acl> {
    Ok(read(fd, ACCESS)?.unwrap_or_else(|| Acl::from_mode(mode)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(tag: u16, perm: u16, id: u32) -> Entry {
        Entry { tag, perm, id }
    }

    #[test]
    fn an_acl_reads_back_as_written_in_the_kernels_order() {
        let acl = Acl(vec![
            entry(OTHER, 5, UNDEFINED),
            entry(USER, 7, 1002),
            entry(MASK, 7, UNDEFINED),
            entry(USER, 6, 1001),
            entry(USER_OBJ, 7, UNDEFINED),
            entry(GROUP_OBJ, 5, UNDEFINED),
        ]);
        let bytes = acl.encode();
        assert_eq!(&bytes[0..4], &2u32.to_le_bytes());
        let tags: Vec<u16> = bytes[4..]
            .as_chunks::<8>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(tags, vec![USER_OBJ, USER, USER, GROUP_OBJ, MASK, OTHER]);
        let ids: Vec<u32> = bytes[4..]
            .as_chunks::<8>()
            .0
            .iter()
            .map(|c| u32::from_le_bytes([c[4], c[5], c[6], c[7]]))
            .collect();
        assert_eq!(ids[1..3], [1001, 1002]);
        let back = Acl::parse(&bytes).unwrap();
        assert_eq!(back.user(1001), Some(6));
        assert_eq!(back.encode(), bytes);
        // Another version, or a length that is not whole entries, is not read.
        assert!(Acl::parse(&[1, 0, 0, 0]).is_none());
        assert!(Acl::parse(&bytes[..bytes.len() - 1]).is_none());
    }

    #[test]
    fn giving_a_user_changes_nobody_elses_rights() {
        // 0640 with no ACL: the owner rw, the group r, others nothing.
        let mode = Acl::from_mode(0o640);
        let given = mode.with_user(2000, R | W | X);
        assert_eq!(given.user(2000), Some(7));
        assert_eq!(given.of(MASK), Some(7));
        assert_eq!(given.of(GROUP_OBJ), Some(R), "the group keeps r alone");
        assert_eq!(given.of(USER_OBJ), Some(R | W));
        assert_eq!(given.of(OTHER), Some(0));
        // A person's own ACL narrowed by a mask: bob rwx under mask r-x could not write, and still cannot.
        let theirs = Acl(vec![
            entry(USER_OBJ, 7, UNDEFINED),
            entry(USER, 7, 3000),
            entry(GROUP_OBJ, 7, UNDEFINED),
            entry(MASK, 5, UNDEFINED),
            entry(OTHER, 0, UNDEFINED),
        ]);
        let given = theirs.with_user(2000, R | W | X);
        let mask = given.of(MASK).unwrap();
        assert_eq!(given.user(3000).unwrap() & mask, 5, "bob's effective rights stay r-x");
        assert_eq!(given.of(GROUP_OBJ).unwrap() & mask, 5, "the group's stay r-x");
        assert_eq!(given.user(2000).unwrap() & mask, 7);
    }

    #[test]
    fn taking_a_user_back_leaves_what_was_there_before() {
        let mode = Acl::from_mode(0o640);
        let back = mode.with_user(2000, R | W | X).without_user(2000);
        assert_eq!(back, mode, "a file with no ACL before has none after");
        let theirs = Acl(vec![
            entry(USER_OBJ, 7, UNDEFINED),
            entry(USER, 5, 3000),
            entry(GROUP_OBJ, 5, UNDEFINED),
            entry(MASK, 5, UNDEFINED),
            entry(OTHER, 0, UNDEFINED),
        ]);
        let back = theirs.with_user(2000, R | W | X).without_user(2000);
        assert_eq!(back.user(2000), None);
        assert_eq!(
            back.of(MASK),
            Some(5),
            "the mask is what bob and the group need, no wider than before"
        );
    }

    #[test]
    fn who_may_pass_is_decided_as_the_kernel_decides_it() {
        // A 0750 home: its owner and its group pass, an agent in neither does not.
        let home = Acl::from_mode(0o750);
        assert!(home.allows(1000, 1000, 1000, &[1000], X));
        assert!(home.allows(1000, 1000, 1500, &[1000], X));
        assert!(!home.allows(1000, 1000, 2000, &[2000, 988], X));
        // With its entry, it does.
        assert!(home.with_user(2000, X).allows(1000, 1000, 2000, &[2000], X));
        // A matching group that does not allow it denies, whatever others have.
        let closed_group = Acl::from_mode(0o705);
        assert!(!closed_group.allows(1000, 988, 2000, &[2000, 988], X));
        assert!(closed_group.allows(1000, 988, 2001, &[2001], X));
        // A mask limits a named entry.
        let masked = Acl(vec![
            entry(USER_OBJ, 7, UNDEFINED),
            entry(USER, 7, 2000),
            entry(GROUP_OBJ, 0, UNDEFINED),
            entry(MASK, 4, UNDEFINED),
            entry(OTHER, 0, UNDEFINED),
        ]);
        assert!(!masked.allows(1000, 1000, 2000, &[2000], X));
        assert!(masked.allows(1000, 1000, 2000, &[2000], R));
    }

    #[test]
    fn a_default_acl_is_held_to_the_systems_umask() {
        let base = Acl::from_mode(0o755).base();
        assert_eq!(base.under_umask(0o022), Acl::from_mode(0o755));
        assert_eq!(base.under_umask(0o077), Acl::from_mode(0o700));
        assert_eq!(Acl::from_mode(0o775).base().under_umask(0o027), Acl::from_mode(0o750));
    }

    #[test]
    fn a_file_made_under_a_default_acl_gets_it_held_to_the_rights_it_was_made_with() {
        let default = Acl(vec![
            entry(USER_OBJ, 7, UNDEFINED),
            entry(USER, 7, 2000),
            entry(GROUP_OBJ, 5, UNDEFINED),
            entry(MASK, 7, UNDEFINED),
            entry(OTHER, 5, UNDEFINED),
        ]);
        let made = default.created(0o640);
        assert_eq!(made.of(USER_OBJ), Some(6));
        assert_eq!(made.of(MASK), Some(4), "the mask is held to the group bits");
        assert_eq!(
            made.user(2000),
            Some(7),
            "a named entry is as the default has it, under the mask"
        );
        assert_eq!(made.of(GROUP_OBJ), Some(5));
        assert_eq!(made.of(OTHER), Some(0));
        // No mask: the owning group's own entry is held instead.
        assert_eq!(Acl::from_mode(0o775).created(0o750), Acl::from_mode(0o750));
        // What the owning group is left with where the ACL goes: its own entry under the mask, never the mask.
        let wide_mask = Acl(vec![
            entry(USER_OBJ, 6, UNDEFINED),
            entry(USER, 7, 2000),
            entry(GROUP_OBJ, 0, UNDEFINED),
            entry(MASK, 7, UNDEFINED),
            entry(OTHER, 0, UNDEFINED),
        ]);
        assert_eq!(wide_mask.base_mode(), 0o600);
    }

    #[test]
    fn a_default_acl_starts_from_the_folders_own_rights() {
        let base = Acl::from_mode(0o750).base();
        assert_eq!(base, Acl::from_mode(0o750));
        let masked = Acl::from_mode(0o770).with_user(2000, R).without_user(9).base();
        assert_eq!(masked.of(GROUP_OBJ), Some(7));
        assert!(!masked.names_anyone());
    }
}
