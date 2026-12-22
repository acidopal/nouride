//! nouride-run — a Nouride agent's command, run as that agent's own user.
//!
//!   nouride-run serve --workspace <dir> [--reads <dir>]… [--credentials <dir>] --service-user <name>
//!                                                    the helper, one connection on stdin/stdout (root)
//!   nouride-run exec [--socket <path>] --agent <id> [--cwd <dir>] [--pid-file <path>]
//!                    [--landlock off|auto|require] [--writable <dir>]… -- <command>…
//!   nouride-run exec --local --workspace <dir> [--reads <dir>]… [--credentials <dir>] --service-user <name> …
//!                                                    the same, for a daemon that is root, in this process
//!   nouride-run put --to <path>                      stdin into a file, as whoever runs it — through `exec`
//!   nouride-run put --under <dir> --at <folder> --name <name> [--mode <octal>] [--group <name>] [--replace]
//!                   [--max-bytes <n>]                 a new file in a tree, no link followed (`put_under.rs`)
//!                   [--make <folders>]                … in folders below it, made where missing
//!                   [--if-sha256 <hex>]               … replacing only the file that hash names
//!   nouride-run get --under <dir> [--max-bytes <n>] -- <path>…
//!                                                    files in a tree, no link followed (`get_under.rs`)
//!   nouride-run groups [--socket <path>] --agent <id> [--group <name>]…
//!   nouride-run remove [--socket <path>] --agent <id>      the agent's user removed, where this helper made it
//!   nouride-run made [--socket <path>] --agent <id>        the agent made again: its starts no longer refused
//!   nouride-run info [--socket <path>]
//!   nouride-run root [--socket <path>] -- check|install
//!                                                    what root installed, against the release the install carries, and
//!                                                    brought to it from files that release signed (`rootset.rs`)
//!   nouride-run grant [--socket <path>] --agent <id> [--read-only] -- <path>
//!                                                    a person's folder given to the agent (`folders.rs`)
//!   nouride-run revoke [--socket <path>] --agent <id> [--now-at <path> | --gone | --drive-gone] -- <path>
//!   nouride-run list [--socket <path>] --agent <id>     the agent's grants, a line each
//!   nouride-run look [--socket <path>] --agent <id> -- <path>
//!                                                    the folder to ask for, for a path the agent was refused at
//!
//! The rules are in `serve.rs` and the files it uses, and nowhere else: see `packages/isolation/README.md`.

mod account;
mod acl;
mod client;
mod drop;
mod folder_ident;
mod folder_record;
mod folder_rules;
mod folder_walk;
mod folders;
mod frame;
mod fsafe;
mod get_under;
mod groups;
mod landlock;
mod leave;
mod manifest;
mod put;
mod put_under;
mod removing;
mod request;
mod rootset;
mod serve;
mod sha256;
mod share;
mod template;

use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt;
use std::path::PathBuf;

const DEFAULT_SOCKET: &str = "/run/nouride-run.sock";

fn usage() -> i32 {
    eprintln!(
        "usage: nouride-run serve --workspace <dir> [--reads <dir>]... [--credentials <dir>] --service-user <name>\n       nouride-run exec [--socket <path> | --local --workspace <dir> [--reads <dir>]... [--credentials <dir>] --service-user <name>] --agent <id> [--cwd <dir>] [--pid-file <path>] [--landlock off|auto|require] [--writable <dir>]... -- <command>...\n       nouride-run put --to <path>\n       nouride-run put --under <dir> --at <folder> --name <name> [--mode <octal>] [--group <name>] [--replace] [--max-bytes <n>] [--if-sha256 <hex>] [--make <folders>]\n       nouride-run get --under <dir> [--max-bytes <n>] -- <path>...\n       nouride-run groups [--socket <path>] --agent <id> [--group <name>]...\n       nouride-run remove [--socket <path>] --agent <id>\n       nouride-run info [--socket <path>]\n       nouride-run root [--socket <path>] -- check|install\n       nouride-run grant|look [--socket <path> | --local ...] --agent <id> [--read-only] -- <path>\n       nouride-run revoke [--socket <path> | --local ...] --agent <id> [--now-at <path> | --gone | --drive-gone] -- <path>\n       nouride-run list [--socket <path> | --local ...] --agent <id>"
    );
    2
}

struct Args {
    socket: Option<PathBuf>,
    local: bool,
    workspace: Option<PathBuf>,
    reads: Vec<PathBuf>,
    credentials: Option<PathBuf>,
    service_user: Option<String>,
    agent: Option<String>,
    cwd: Option<PathBuf>,
    pid_file: Option<PathBuf>,
    groups: Vec<String>,
    landlock: landlock::Mode,
    writable: Vec<PathBuf>,
    to: Option<PathBuf>,
    under: Option<PathBuf>,
    at: Option<String>,
    make: Option<String>,
    name: Option<String>,
    mode: Option<u32>,
    replace: bool,
    read_only: bool,
    now_at: Option<Vec<u8>>,
    gone: bool,
    drive_gone: bool,
    max_bytes: Option<u64>,
    if_sha256: Option<[u8; 32]>,
    command: Vec<Vec<u8>>,
}

fn parse(mut rest: impl Iterator<Item = OsString>) -> Option<Args> {
    let mut args = Args {
        socket: None,
        local: false,
        workspace: None,
        reads: vec![],
        credentials: None,
        service_user: None,
        agent: None,
        cwd: None,
        pid_file: None,
        groups: vec![],
        landlock: landlock::Mode::Off,
        writable: vec![],
        to: None,
        under: None,
        at: None,
        make: None,
        name: None,
        mode: None,
        replace: false,
        read_only: false,
        now_at: None,
        gone: false,
        drive_gone: false,
        max_bytes: None,
        if_sha256: None,
        command: vec![],
    };
    while let Some(arg) = rest.next() {
        let text = arg.to_str()?.to_string();
        let mut value = || rest.next().and_then(|v| v.into_string().ok());
        match text.as_str() {
            "--socket" => args.socket = Some(PathBuf::from(value()?)),
            "--local" => args.local = true,
            "--workspace" => args.workspace = Some(PathBuf::from(value()?)),
            "--reads" => args.reads.push(PathBuf::from(value()?)),
            "--credentials" => args.credentials = Some(PathBuf::from(value()?)),
            "--service-user" => args.service_user = Some(value()?),
            "--agent" => args.agent = Some(value()?),
            "--cwd" => args.cwd = Some(PathBuf::from(value()?)),
            "--pid-file" => args.pid_file = Some(PathBuf::from(value()?)),
            "--group" => args.groups.push(value()?),
            "--landlock" => args.landlock = landlock::Mode::parse(value()?.as_bytes())?,
            "--writable" => args.writable.push(PathBuf::from(value()?)),
            "--to" => args.to = Some(PathBuf::from(value()?)),
            "--under" => args.under = Some(PathBuf::from(value()?)),
            "--at" => args.at = Some(value()?),
            "--make" => args.make = Some(value()?),
            "--name" => args.name = Some(value()?),
            "--mode" => args.mode = Some(u32::from_str_radix(&value()?, 8).ok()?),
            "--replace" => args.replace = true,
            "--read-only" => args.read_only = true,
            "--now-at" => args.now_at = Some(value()?.into_bytes()),
            "--gone" => args.gone = true,
            "--drive-gone" => args.drive_gone = true,
            "--max-bytes" => args.max_bytes = Some(value()?.parse().ok()?),
            "--if-sha256" => args.if_sha256 = Some(sha256::from_hex(&value()?)?),
            "--" => {
                args.command = rest.map(|arg| arg.into_vec()).collect();
                break;
            }
            _ => return None,
        }
    }
    Some(args)
}

fn settings(args: &Args) -> Option<serve::Settings> {
    let settings = serve::Settings {
        workspace: args.workspace.clone()?,
        reads: args.reads.clone(),
        credentials: args.credentials.clone(),
        service_user: args.service_user.clone()?,
    };
    // Every folder it changes as root is named whole by the unit; a relative one would be wherever it was started.
    let absolute = settings.workspace.is_absolute()
        && settings.reads.iter().all(|dir| dir.is_absolute())
        && settings.credentials.as_ref().is_none_or(|dir| dir.is_absolute());
    absolute.then_some(settings)
}

fn main() {
    let mut all = std::env::args_os().skip(1);
    let Some(verb) = all.next().and_then(|v| v.into_string().ok()) else {
        std::process::exit(usage());
    };
    if verb == "--version" {
        println!("nouride-run {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    let Some(args) = parse(all) else {
        std::process::exit(usage());
    };
    let target = || -> Option<client::Target> {
        if args.local {
            Some(client::Target {
                socket: None,
                local: Some(settings(&args)?),
            })
        } else {
            Some(client::Target {
                socket: Some(args.socket.clone().unwrap_or_else(|| PathBuf::from(DEFAULT_SOCKET))),
                local: None,
            })
        }
    };
    let code = match verb.as_str() {
        "serve" => match settings(&args) {
            Some(settings) => serve::serve(&settings),
            _ => usage(),
        },
        "exec" => match (target(), args.agent.clone()) {
            (Some(target), Some(agent)) if !args.command.is_empty() => client::exec(
                &target,
                client::Exec {
                    agent,
                    cwd: args.cwd.clone(),
                    argv: args.command.clone(),
                    pid_file: args.pid_file.clone(),
                    landlock: args.landlock,
                    writable: args.writable.clone(),
                },
            ),
            _ => usage(),
        },
        "put" => match (&args.to, &args.under, &args.name) {
            (Some(to), None, None) if to.is_absolute() => put::put(to),
            (None, Some(under), Some(name)) if under.is_absolute() && args.groups.len() <= 1 => {
                put_under::put_under(&put_under::Under {
                    under: under.clone(),
                    at: args.at.clone().unwrap_or_default().into_bytes(),
                    make: args.make.clone().unwrap_or_default().into_bytes(),
                    name: name.clone().into_bytes(),
                    mode: args.mode.unwrap_or(0o664),
                    group: args.groups.first().cloned(),
                    replace: args.replace,
                    max_bytes: args.max_bytes.unwrap_or(100 * 1024 * 1024),
                    if_sha256: args.if_sha256,
                })
            }
            _ => usage(),
        },
        "get" => match &args.under {
            Some(under) if under.is_absolute() && !args.command.is_empty() => get_under::get_under(&get_under::Get {
                under: under.clone(),
                paths: args.command.clone(),
                max_bytes: args.max_bytes.unwrap_or(10 * 1024 * 1024),
            }),
            _ => usage(),
        },
        "groups" => match (target(), args.agent.clone()) {
            (Some(target), Some(agent)) => client::groups(&target, agent, args.groups.clone()),
            _ => usage(),
        },
        "remove" => match (target(), args.agent.clone()) {
            // An id that is no agent's is refused here too, before `--local` looks anything up.
            (Some(target), Some(agent)) if request::valid_agent(&agent) => client::remove(&target, agent),
            _ => usage(),
        },
        "made" => match (target(), args.agent.clone()) {
            (Some(target), Some(agent)) if request::valid_agent(&agent) => client::made(&target, agent),
            _ => usage(),
        },
        "list" => match (target(), args.agent.clone()) {
            (Some(target), Some(agent)) if request::valid_agent(&agent) && args.command.is_empty() => {
                client::folder(&target, request::Op::List, agent, vec![])
            }
            _ => usage(),
        },
        verb @ ("grant" | "revoke" | "look") => match (target(), args.agent.clone(), args.command.as_slice()) {
            (Some(target), Some(agent), [path])
                if request::valid_agent(&agent)
                    && path.first() == Some(&b'/')
                    && (verb == "revoke" || (args.now_at.is_none() && !args.gone)) =>
            {
                let (op, argv) = match verb {
                    "grant" => (
                        request::Op::Grant,
                        vec![
                            path.clone(),
                            if args.read_only { b"r".to_vec() } else { b"rw".to_vec() },
                        ],
                    ),
                    "revoke" => match (&args.now_at, args.gone, args.drive_gone) {
                        (None, false, false) => (request::Op::Revoke, vec![path.clone()]),
                        (Some(now), false, false) => {
                            (request::Op::Revoke, vec![path.clone(), b"at".to_vec(), now.clone()])
                        }
                        (None, true, false) => (request::Op::Revoke, vec![path.clone(), b"gone".to_vec()]),
                        (None, false, true) => (request::Op::Revoke, vec![path.clone(), b"drive-gone".to_vec()]),
                        _ => std::process::exit(usage()),
                    },
                    _ => (request::Op::Look, vec![path.clone()]),
                };
                client::folder(&target, op, agent, argv)
            }
            _ => usage(),
        },
        "root" => match (target(), args.command.as_slice()) {
            (Some(target), [mode]) if mode == b"check" || mode == b"install" => client::root(&target, mode.clone()),
            _ => usage(),
        },
        "info" => match target() {
            Some(target) => client::info(&target),
            None => usage(),
        },
        _ => usage(),
    };
    std::process::exit(code);
}
