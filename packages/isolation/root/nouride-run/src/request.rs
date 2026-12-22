//! One request: what to run, and for which agent. Read whole before anything is done with it.

use crate::frame::{self, read_frame, write_frame};
use crate::landlock::Mode;
use std::io::{self, Read, Write};

/// The wire's own version: every request's first frame, and `info`'s `protocol=` line. Frozen. A daemon from before the
/// level below refuses a helper whose `protocol=` is anything else and runs every agent's command as its own user, so a
/// helper that raised it would take isolation from the daemon a rollback puts back.
pub const WIRE: &str = "1";

/// What this helper can be asked, as one number: raised by one with every request, flag or unit need it gains. Nothing
/// it serves is ever changed or taken away, so it serves every daemon older than itself (the record the contract test
/// `helper-protocol` keeps holds both). `info` says it as `level=`; a daemon needs at least the one it was built with.
pub const PROTOCOL: u32 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    /// Run `argv` as the agent.
    Run,
    /// Bring the agent's groups to `groups`: Nouride's own and the machine's it may be given (`groups.rs`).
    Groups,
    /// The helper's version and the workspace it serves, so the daemon can check it is the one it expects.
    Info,
    /// Remove the agent's user, where this helper made it: its processes ended, its files in the workspace handed to
    /// the service user. For an agent the daemon has deleted.
    Remove,
    /// Give the agent a person's folder (`argv`: the path, then `r` or `rw`): `folders.rs`.
    Grant,
    /// Take a folder given back (`argv`: the path where it was given; then `at` and where the person says it is now, or
    /// `gone` where they say it was deleted).
    Revoke,
    /// The folder to ask for, for a path the agent was refused at (`argv`: the path). Nothing is changed.
    Look,
    /// The agent's grants, as the helper keeps them. Nothing is changed.
    List,
    /// The agent made again, or anew, by the daemon: what its removal left refusing every start as it is let go.
    Made,
    /// What root installed, against the release the install carries (`argv`: `check`, which changes nothing, or
    /// `install`): `rootset.rs`. Names no agent.
    Root,
}

#[derive(Debug, Default)]
pub struct Request {
    pub op: Option<Op>,
    pub agent: String,
    pub argv: Vec<Vec<u8>>,
    pub cwd: Option<Vec<u8>>,
    pub env: Vec<Vec<u8>>,
    pub groups: Vec<String>,
    pub landlock: Mode,
    pub writable: Vec<Vec<u8>>,
}

/// Bounds a request is held to, so a client cannot make the root process hold an unbounded one.
const MAX_ARGS: usize = 4096;
const MAX_ENV: usize = 1024;
const MAX_WRITABLE: usize = 64;
const MAX_TOTAL: usize = 8 * 1024 * 1024;

/// Ids an agent may not have, whatever the pattern says: the names `agents/` reserves, and `root`.
/// `agents` and `creds` would be the users `nr-agents` and `nr-creds`: the names of the groups every agent and the
/// credentials folder are given by.
const RESERVED: &[&str] = &["root", "shared", "skills", "agents", "creds"];

/// An agent id that can be a user's name: `nr-` and at most 29 more of `[a-z0-9-]`, starting with a letter or digit.
/// Everything else names nothing — `../root`, `root`, `Nouva`, an empty id.
pub fn valid_agent(id: &str) -> bool {
    let bytes = id.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 29
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        && !RESERVED.contains(&id)
        // `nr-gone-<number>` is a removed agent's kept account (`account::tombstone`).
        && !id.strip_prefix("gone-").is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()))
}

/// The user an agent's commands run as.
pub fn user_of(agent: &str) -> String {
    format!("nr-{agent}")
}

impl Request {
    pub fn write_to(&self, out: &mut impl Write) -> io::Result<()> {
        write_frame(out, frame::VERSION, WIRE.as_bytes())?;
        let op = match self.op {
            Some(Op::Run) | None => "run",
            Some(Op::Groups) => "groups",
            Some(Op::Info) => "info",
            Some(Op::Remove) => "remove",
            Some(Op::Grant) => "grant",
            Some(Op::Revoke) => "revoke",
            Some(Op::Look) => "look",
            Some(Op::List) => "list",
            Some(Op::Made) => "made",
            Some(Op::Root) => "root",
        };
        write_frame(out, frame::OP, op.as_bytes())?;
        write_frame(out, frame::AGENT, self.agent.as_bytes())?;
        for arg in &self.argv {
            write_frame(out, frame::ARG, arg)?;
        }
        if let Some(cwd) = &self.cwd {
            write_frame(out, frame::CWD, cwd)?;
        }
        for pair in &self.env {
            write_frame(out, frame::ENV, pair)?;
        }
        for group in &self.groups {
            write_frame(out, frame::GROUP, group.as_bytes())?;
        }
        write_frame(out, frame::LANDLOCK, self.landlock.name().as_bytes())?;
        for dir in &self.writable {
            write_frame(out, frame::WRITABLE, dir)?;
        }
        write_frame(out, frame::END, b"")
    }

    /// Read a request up to its end frame. An error is a reason, said to the client as a refusal.
    pub fn read_from(input: &mut impl Read) -> Result<Request, String> {
        let mut request = Request::default();
        let mut total = 0usize;
        let mut version = false;
        loop {
            let (kind, payload) = match read_frame(input) {
                Ok(Some(frame)) => frame,
                Ok(None) => return Err("the request ended before its end".into()),
                Err(err) => return Err(format!("the request could not be read: {err}")),
            };
            total += payload.len();
            if total > MAX_TOTAL {
                return Err("the request is too large".into());
            }
            match kind {
                frame::VERSION => {
                    if payload != WIRE.as_bytes() {
                        return Err(format!(
                            "protocol {} is not this helper's ({WIRE})",
                            String::from_utf8_lossy(&payload)
                        ));
                    }
                    version = true;
                }
                frame::OP => {
                    request.op = Some(match payload.as_slice() {
                        b"run" => Op::Run,
                        b"groups" => Op::Groups,
                        b"info" => Op::Info,
                        b"remove" => Op::Remove,
                        b"grant" => Op::Grant,
                        b"revoke" => Op::Revoke,
                        b"look" => Op::Look,
                        b"list" => Op::List,
                        b"made" => Op::Made,
                        b"root" => Op::Root,
                        other => return Err(format!("no such operation: {}", String::from_utf8_lossy(other))),
                    })
                }
                frame::AGENT => {
                    request.agent = String::from_utf8(payload).map_err(|_| "an agent id is text".to_string())?
                }
                frame::ARG => {
                    if request.argv.len() >= MAX_ARGS {
                        return Err("too many arguments".into());
                    }
                    if payload.contains(&0) {
                        return Err("an argument holds a NUL byte".into());
                    }
                    request.argv.push(payload);
                }
                frame::CWD => {
                    if payload.contains(&0) {
                        return Err("the working directory holds a NUL byte".into());
                    }
                    request.cwd = Some(payload);
                }
                frame::ENV => {
                    if request.env.len() >= MAX_ENV {
                        return Err("too many environment variables".into());
                    }
                    let eq = payload.iter().position(|b| *b == b'=');
                    if eq.is_none() || eq == Some(0) || payload.contains(&0) {
                        return Err("an environment variable is not NAME=value".into());
                    }
                    request.env.push(payload);
                }
                frame::GROUP => request
                    .groups
                    .push(String::from_utf8(payload).map_err(|_| "a group is text".to_string())?),
                frame::LANDLOCK => {
                    request.landlock = Mode::parse(&payload).ok_or("landlock is off, auto or require".to_string())?
                }
                frame::WRITABLE => {
                    if request.writable.len() >= MAX_WRITABLE {
                        return Err("too many writable folders".into());
                    }
                    if payload.first() != Some(&b'/') || payload.contains(&0) {
                        return Err("a writable folder is an absolute path".into());
                    }
                    request.writable.push(payload);
                }
                frame::END => break,
                other => return Err(format!("unknown request field {other}")),
            }
        }
        if !version {
            return Err("the request names no protocol version".into());
        }
        if request.op.is_none() {
            return Err("the request names no operation".into());
        }
        if request.op == Some(Op::Root) {
            // Nothing but which of the two: where the install is and what goes where are never a request's to say.
            return match request.argv.as_slice() {
                [mode] if mode == b"check" || mode == b"install" => Ok(request),
                _ => Err("what root installed is checked or installed, and the request says neither".into()),
            };
        }
        if request.op != Some(Op::Info) && !valid_agent(&request.agent) {
            return Err(format!(
                "{:?} is not an agent id this helper runs as — [a-z0-9-], at most 29, not reserved",
                request.agent
            ));
        }
        if request.op == Some(Op::Run) && request.argv.is_empty() {
            return Err("nothing to run".into());
        }
        folder_arguments(&request)?;
        Ok(request)
    }
}

/// A folder operation names one absolute path, and a grant whether it reads (`r`) or reads and writes (`rw`); a revoke
/// may say where the folder is now (`at` and its full path) or that it is gone; a list names none.
fn folder_arguments(request: &Request) -> Result<(), String> {
    let argv = &request.argv;
    let wanted = match request.op {
        Some(Op::Grant) => 2,
        Some(Op::Revoke) => match argv.get(1).map(Vec::as_slice) {
            None => 1,
            Some(b"gone" | b"drive-gone") => 2,
            Some(b"at") if argv.get(2).is_some_and(|now| now.first() == Some(&b'/')) => 3,
            Some(_) => {
                return Err("a folder taken back is said to be at a full path now, gone, or on a drive gone".into())
            }
        },
        Some(Op::Look) => 1,
        Some(Op::List) if argv.is_empty() => return Ok(()),
        Some(Op::List) => return Err("a list names no folder".into()),
        _ => return Ok(()),
    };
    if argv.len() != wanted || argv[0].first() != Some(&b'/') {
        return Err("a folder is named by its full path, once".into());
    }
    if request.op == Some(Op::Grant) && crate::folder_record::Access::parse(&argv[1]).is_none() {
        return Err("a folder is given to read (r) or to read and write (rw)".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agent_id_is_a_user_name_or_nothing() {
        for ok in [
            "nouva",
            "nix",
            "a",
            "agent-2",
            "0day",
            "a2345678901234567890123456789",
            "gone-fishing",
            "gone-",
        ] {
            assert!(valid_agent(ok), "{ok}");
        }
        for bad in [
            "",
            "../root",
            "root",
            "shared",
            "skills",
            "gone-940",
            "agents",
            "creds",
            "Nouva",
            "nou va",
            "-x",
            "a/b",
            "nouva\n",
            "a234567890123456789012345678901",
        ] {
            assert!(!valid_agent(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_request_reads_back_as_written() {
        let request = Request {
            op: Some(Op::Run),
            agent: "nouva".into(),
            argv: vec![b"ls".to_vec(), b"-la".to_vec()],
            cwd: Some(b"/tmp".to_vec()),
            env: vec![b"PATH=/usr/bin".to_vec()],
            groups: vec![],
            landlock: Mode::Require,
            writable: vec![b"/srv/project".to_vec()],
        };
        let mut wire = Vec::new();
        request.write_to(&mut wire).unwrap();
        let read = Request::read_from(&mut wire.as_slice()).unwrap();
        assert_eq!(read.argv, request.argv);
        assert_eq!(read.cwd, request.cwd);
        assert_eq!(read.env, request.env);
        assert_eq!(read.landlock, Mode::Require);
        assert_eq!(read.writable, request.writable);
    }

    /// A request as the wire may carry it, frame by frame: what `write_to` would never make.
    fn wire(frames: &[(u8, &[u8])]) -> Vec<u8> {
        let mut out = Vec::new();
        for (kind, payload) in frames {
            write_frame(&mut out, *kind, payload).unwrap();
        }
        out
    }

    fn refusal(frames: &[(u8, &[u8])]) -> String {
        Request::read_from(&mut wire(frames).as_slice()).unwrap_err()
    }

    #[test]
    fn a_request_of_another_protocol_or_past_its_bounds_is_a_reason_not_a_run() {
        let v1 = (frame::VERSION, WIRE.as_bytes());
        let run = (frame::OP, &b"run"[..]);
        let agent = (frame::AGENT, &b"nouva"[..]);
        let id = (frame::ARG, &b"id"[..]);
        let end = (frame::END, &b""[..]);
        assert!(refusal(&[run, agent, id, end]).contains("names no protocol version"));
        assert!(refusal(&[(frame::VERSION, &b"2"[..]), run, agent, id, end]).contains("is not this helper's"));
        // A NUL ends a C string early: what reached `execve` would not be what was asked, nor what the audit shows.
        assert!(refusal(&[v1, run, agent, (frame::ARG, &b"echo x\0y"[..]), end]).contains("NUL byte"));
        assert!(refusal(&[v1, run, agent, id, (frame::CWD, &b"/tmp\0/etc"[..]), end]).contains("NUL byte"));
        // A writable folder is named whole, or Landlock would read it against wherever the helper stands.
        assert!(refusal(&[v1, run, agent, id, (frame::WRITABLE, &b"relative/dir"[..]), end]).contains("absolute path"));
        // Bounded, so a client cannot make the root process hold what it likes: three frames of 3 MB pass 8 MB.
        let big = vec![b'x'; 3 * 1024 * 1024];
        let arg = (frame::ARG, big.as_slice());
        assert_eq!(
            refusal(&[v1, run, agent, arg, arg, arg, end]),
            "the request is too large"
        );
    }

    #[test]
    fn remove_names_an_agent_as_run_does_or_is_refused() {
        let v1 = (frame::VERSION, WIRE.as_bytes());
        let remove = (frame::OP, &b"remove"[..]);
        let end = (frame::END, &b""[..]);
        let read = Request::read_from(&mut wire(&[v1, remove, (frame::AGENT, &b"nouva"[..]), end]).as_slice()).unwrap();
        assert_eq!(read.op, Some(Op::Remove));
        assert_eq!(read.agent, "nouva");
        // Never a name that is not an agent's: `root` would be the user `nr-root`, and `../x` no user at all.
        for bad in [&b"root"[..], b"shared", b"../nouva", b"Nouva", b""] {
            assert!(refusal(&[v1, remove, (frame::AGENT, bad), end]).contains("not an agent id"));
        }
        assert!(refusal(&[v1, remove, end]).contains("not an agent id"));
        // An operation this helper does not have is said by name: what an older helper answers to `remove`.
        assert_eq!(
            refusal(&[v1, (frame::OP, &b"erase"[..]), (frame::AGENT, &b"nouva"[..]), end]),
            "no such operation: erase"
        );
    }

    #[test]
    fn root_says_check_or_install_and_nothing_else() {
        let v1 = (frame::VERSION, WIRE.as_bytes());
        let root = (frame::OP, &b"root"[..]);
        let end = (frame::END, &b""[..]);
        for mode in [&b"check"[..], b"install"] {
            let read = Request::read_from(&mut wire(&[v1, root, (frame::ARG, mode), end]).as_slice()).unwrap();
            assert_eq!((read.op, read.argv), (Some(Op::Root), vec![mode.to_vec()]));
        }
        // No path, no second word, no other word: where the install is comes from root's own file.
        let dir = (frame::ARG, &b"/srv/elsewhere"[..]);
        for bad in [
            vec![v1, root, end],
            vec![v1, root, dir, end],
            vec![v1, root, (frame::ARG, &b"install"[..]), dir, end],
            vec![v1, root, (frame::ARG, &b"restore"[..]), end],
        ] {
            assert!(refusal(&bad).contains("says neither"));
        }
    }

    #[test]
    fn a_folder_operation_names_one_full_path_and_how() {
        let v1 = (frame::VERSION, WIRE.as_bytes());
        let agent = (frame::AGENT, &b"nouva"[..]);
        let end = (frame::END, &b""[..]);
        let grant = (frame::OP, &b"grant"[..]);
        let path = (frame::ARG, &b"/home/tester/projects"[..]);
        let read =
            Request::read_from(&mut wire(&[v1, grant, agent, path, (frame::ARG, &b"rw"[..]), end]).as_slice()).unwrap();
        assert_eq!(read.op, Some(Op::Grant));
        assert!(refusal(&[v1, grant, agent, path, (frame::ARG, &b"x"[..]), end])
            .contains("read (r) or to read and write (rw)"));
        assert!(refusal(&[v1, grant, agent, path, end]).contains("full path, once"));
        assert!(refusal(&[
            v1,
            grant,
            agent,
            (frame::ARG, &b"relative"[..]),
            (frame::ARG, &b"r"[..]),
            end
        ])
        .contains("full path"));
        for op in [&b"revoke"[..], b"look"] {
            assert!(Request::read_from(&mut wire(&[v1, (frame::OP, op), agent, path, end]).as_slice()).is_ok());
            assert!(refusal(&[v1, (frame::OP, op), agent, end]).contains("full path, once"));
        }
        // A revoke may say where the folder is now, that it is gone, or that its drive is; nothing else.
        let revoke = (frame::OP, &b"revoke"[..]);
        let (at, gone) = ((frame::ARG, &b"at"[..]), (frame::ARG, &b"gone"[..]));
        let drive_gone = (frame::ARG, &b"drive-gone"[..]);
        let now = (frame::ARG, &b"/srv/moved"[..]);
        for ok in [
            vec![v1, revoke, agent, path, at, now, end],
            vec![v1, revoke, agent, path, gone, end],
            vec![v1, revoke, agent, path, drive_gone, end],
        ] {
            assert!(Request::read_from(&mut wire(&ok).as_slice()).is_ok());
        }
        assert!(refusal(&[v1, revoke, agent, path, at, end]).contains("at a full path now, gone, or on a drive gone"));
        assert!(refusal(&[v1, revoke, agent, path, at, (frame::ARG, &b"moved"[..]), end]).contains("full path now"));
        assert!(refusal(&[v1, revoke, agent, path, (frame::ARG, &b"rw"[..]), end]).contains("on a drive gone"));
        assert!(refusal(&[v1, revoke, agent, path, drive_gone, now, end]).contains("full path, once"));
        assert!(refusal(&[v1, revoke, agent, path, gone, now, end]).contains("full path, once"));
        assert!(refusal(&[v1, (frame::OP, &b"look"[..]), agent, path, gone, end]).contains("full path, once"));
        // Never for a name that is no agent's.
        assert!(refusal(&[
            v1,
            grant,
            (frame::AGENT, &b"root"[..]),
            path,
            (frame::ARG, &b"r"[..]),
            end
        ])
        .contains("not an agent id"));
    }

    #[test]
    fn a_bad_request_is_a_reason_not_a_run() {
        let mut wire = Vec::new();
        Request {
            op: Some(Op::Run),
            agent: "../root".into(),
            argv: vec![b"id".to_vec()],
            ..Default::default()
        }
        .write_to(&mut wire)
        .unwrap();
        assert!(Request::read_from(&mut wire.as_slice())
            .unwrap_err()
            .contains("not an agent id"));

        let mut empty = Vec::new();
        Request {
            op: Some(Op::Run),
            agent: "nouva".into(),
            ..Default::default()
        }
        .write_to(&mut empty)
        .unwrap();
        assert_eq!(Request::read_from(&mut empty.as_slice()).unwrap_err(), "nothing to run");

        let mut env = Vec::new();
        Request {
            op: Some(Op::Run),
            agent: "nouva".into(),
            argv: vec![b"id".to_vec()],
            env: vec![b"=x".to_vec()],
            ..Default::default()
        }
        .write_to(&mut env)
        .unwrap();
        assert!(Request::read_from(&mut env.as_slice())
            .unwrap_err()
            .contains("NAME=value"));
    }
}
