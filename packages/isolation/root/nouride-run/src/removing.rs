//! An agent being removed (`account::remove_user`) has nothing new started as it: a command that started after its
//! processes were ended and before its user went made files the walk never saw, under a number given out again later
//! (Nox, N1(c)). Each agent has a lock in the helper's state, root's. The removal holds it alone from before it ends the
//! agent's processes until it is over; a command or a grant holds it shared, without waiting, from its check until the
//! command has started as the agent or the grant is done. So a command that passed its check has started before the
//! removal begins, and is ended with the rest; one asked for while the removal holds it is refused.

use crate::folder_record::STATE;
use crate::fsafe::{check, cstr};
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};

const DIR: &str = "removing";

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

/// Held shared for a command or a grant of the agent's; refused, at once, while the agent is being removed.
pub fn starting(agent: &str) -> Result<Held, String> {
    let fd = lock_file(agent).map_err(|err| format!("the helper's lock for {agent}: {err}"))?;
    if let Err(err) = check(unsafe { libc::flock(fd.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) }) {
        return Err(match err.raw_os_error() {
            Some(libc::EWOULDBLOCK) => format!("{agent} is being removed: nothing more runs as it"),
            _ => format!("the helper's lock for {agent}: {err}"),
        });
    }
    Ok(Held { _lock: fd })
}

/// Held alone for the agent's removal, once every command and grant that passed its check has started or is done.
pub fn removing(agent: &str) -> Result<Held, String> {
    let fd = lock_file(agent).map_err(|err| format!("the helper's lock for {agent}: {err}"))?;
    check(unsafe { libc::flock(fd.as_raw_fd(), libc::LOCK_EX) })
        .map_err(|err| format!("the helper's lock for {agent}: {err}"))?;
    Ok(Held { _lock: fd })
}
