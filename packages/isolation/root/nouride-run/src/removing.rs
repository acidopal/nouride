//! An agent being removed (`account::remove_user`) has nothing new started as it: a command that started after its
//! processes were ended and before its user went made files the walk never saw, under a number given out again later
//! (Nox, N1(c)). Each agent has a lock in the helper's state, root's. The removal holds it alone from before it ends the
//! agent's processes until it is over; a command or a grant holds it shared, without waiting, from its check until the
//! command has started as the agent or the grant is done. So a command that passed its check has started before the
//! removal begins, and is ended with the rest; one asked for while the removal holds it is refused.
//!
//! And once it is over, the lock says so (`removed`): a run still on its way, or one asked for later by anything that
//! kept the agent's id, would make its user again, a user nobody removes. Every start is refused until the daemon says
//! the agent is made again (`made`), which it does for an agent it loads. The removal waits for what holds the lock
//! shared for a time, then is refused: a grant walking a drive that hangs held it, and the removal with it, for ever.

use crate::folder_record::STATE;
use crate::fsafe::{check, cstr};
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::time::{Duration, Instant};

const DIR: &str = "removing";
/// What the lock holds once the agent's removal is over.
const REMOVED: &[u8] = b"removed\n";
/// How long a removal waits for a command or a grant that holds the lock shared before it is refused.
const REMOVAL_WAITS: Duration = Duration::from_secs(30);

/// The agent's lock, held while it is: shared by a command or a grant, alone by the removal.
pub struct Held {
    _lock: OwnedFd,
}

/// `<state>/removing/<agent>.lock`, made where it is not, no link followed: closed when a command starts (`O_CLOEXEC`),
/// so a command never holds it.
fn lock_file(agent: &str) -> io::Result<OwnedFd> {
    for dir in [STATE.to_string(), format!("{STATE}/{DIR}")] {
        let c = cstr(dir.as_bytes())?;
        if let Err(err) = check(unsafe { libc::mkdir(c.as_ptr(), 0o700) }) {
            if err.kind() != io::ErrorKind::AlreadyExists {
                return Err(err);
            }
        }
    }
    let c = cstr(format!("{STATE}/{DIR}/{agent}.lock").as_bytes())?;
    let fd = unsafe {
        libc::open(
            c.as_ptr(),
            libc::O_RDWR | libc::O_CREAT | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    Ok(unsafe { OwnedFd::from_raw_fd(check(fd)?) })
}

/// Held shared for a command or a grant of the agent's; refused, at once, while the agent is being removed, and once it
/// was removed until it is made again.
pub fn starting(agent: &str) -> Result<Held, String> {
    let fd = lock_file(agent).map_err(|err| format!("the helper's lock for {agent}: {err}"))?;
    if let Err(err) = check(unsafe { libc::flock(fd.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) }) {
        return Err(match err.raw_os_error() {
            Some(libc::EWOULDBLOCK) => format!("{agent} is being removed: nothing more runs as it"),
            _ => format!("the helper's lock for {agent}: {err}"),
        });
    }
    if said(&fd) == REMOVED {
        return Err(format!(
            "{agent} was removed: nothing runs as it until it is made again"
        ));
    }
    Ok(Held { _lock: fd })
}

/// Held alone for the agent's removal, once every command and grant that passed its check has started or is done; refused
/// where one still holds it after `REMOVAL_WAITS`. Marked removed at once: a helper killed between `userdel` and the
/// end of the removal left no mark, and a run still on its way made the user again.
pub fn removing(agent: &str) -> Result<Removing, String> {
    let fd = alone(agent)?;
    write(&fd, REMOVED).map_err(|err| format!("the helper's lock for {agent}: {err}"))?;
    Ok(Removing { fd })
}

/// The agent's removal under way, marked removed for every start; `failed` takes the mark back.
pub struct Removing {
    fd: OwnedFd,
}

impl Removing {
    /// The removal stopped with the agent's user still there: it runs as before.
    pub fn failed(&self) -> Result<(), String> {
        write(&self.fd, b"").map_err(|err| format!("the helper's lock: {err}"))
    }
}

/// The agent made again, or anew, by the daemon: what a removal left refusing its starts is let go.
pub fn made(agent: &str) -> Result<(), String> {
    let fd = alone(agent)?;
    write(&fd, b"").map_err(|err| format!("the helper's lock for {agent}: {err}"))
}

/// The lock held alone, waiting at most `REMOVAL_WAITS` for whatever holds it shared.
fn alone(agent: &str) -> Result<OwnedFd, String> {
    let fd = lock_file(agent).map_err(|err| format!("the helper's lock for {agent}: {err}"))?;
    let until = Instant::now() + REMOVAL_WAITS;
    loop {
        match check(unsafe { libc::flock(fd.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) }) {
            Ok(_) => return Ok(fd),
            Err(err) if err.raw_os_error() == Some(libc::EWOULDBLOCK) && Instant::now() < until => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(err) if err.raw_os_error() == Some(libc::EWOULDBLOCK) => {
                return Err(format!(
                    "a command or a folder of {agent}'s is still being started after {} seconds, so it is not removed now: try again",
                    REMOVAL_WAITS.as_secs()
                ))
            }
            Err(err) => return Err(format!("the helper's lock for {agent}: {err}")),
        }
    }
}

/// What the lock file holds, at most a line.
fn said(fd: &OwnedFd) -> Vec<u8> {
    let mut buf = [0u8; 16];
    let n = unsafe { libc::pread(fd.as_raw_fd(), buf.as_mut_ptr().cast(), buf.len(), 0) };
    if n <= 0 {
        return Vec::new();
    }
    buf[..n as usize].to_vec()
}

fn write(fd: &OwnedFd, bytes: &[u8]) -> io::Result<()> {
    check(unsafe { libc::ftruncate(fd.as_raw_fd(), 0) })?;
    if !bytes.is_empty() {
        let n = unsafe { libc::pwrite(fd.as_raw_fd(), bytes.as_ptr().cast(), bytes.len(), 0) };
        if n != bytes.len() as isize {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}
