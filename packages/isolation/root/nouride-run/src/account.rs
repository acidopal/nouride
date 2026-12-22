//! Agents' users and groups: made by this helper only, and only of the shape it makes.

use crate::request::user_of;
use std::ffi::{CStr, CString};
use std::path::Path;
use std::process::Command;

/// Every agent is in it: the shared workspace is its group's. Made by `install.sh`, which adds the service user too.
pub const AGENTS_GROUP: &str = "nr-agents";
/// The shared credentials directory's group: an agent in it reads the files `exec` uses by path. Optional.
pub const CREDS_GROUP: &str = "nr-creds";
/// The groups `op: groups` may hand out, beyond `nr-agents`, which every agent keeps.
const GRANTABLE: &[&str] = &[CREDS_GROUP];

pub struct User {
    pub uid: libc::uid_t,
    pub gid: libc::gid_t,
    pub gecos: String,
}

/// The marker a user this helper made carries, so one somebody else made under the same name is never run as.
pub fn marker(agent: &str) -> String {
    format!("nouride agent {agent}")
}

pub fn lookup_user(name: &str) -> Option<User> {
    let c = CString::new(name).ok()?;
    let mut pwd: libc::passwd = unsafe { std::mem::zeroed() };
    let mut buf = vec![0 as libc::c_char; 16 * 1024];
    let mut result: *mut libc::passwd = std::ptr::null_mut();
    let rc = unsafe { libc::getpwnam_r(c.as_ptr(), &mut pwd, buf.as_mut_ptr(), buf.len(), &mut result) };
    if rc != 0 || result.is_null() {
        return None;
    }
    let gecos = if pwd.pw_gecos.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(pwd.pw_gecos) }.to_string_lossy().into_owned()
    };
    Some(User {
        uid: pwd.pw_uid,
        gid: pwd.pw_gid,
        gecos,
    })
}

pub fn lookup_group(name: &str) -> Option<libc::gid_t> {
    let c = CString::new(name).ok()?;
    let mut grp: libc::group = unsafe { std::mem::zeroed() };
    let mut buf = vec![0 as libc::c_char; 64 * 1024];
    let mut result: *mut libc::group = std::ptr::null_mut();
    let rc = unsafe { libc::getgrnam_r(c.as_ptr(), &mut grp, buf.as_mut_ptr(), buf.len(), &mut result) };
    if rc != 0 || result.is_null() {
        return None;
    }
    Some(grp.gr_gid)
}

/// Every group `name` is in, its own first — what the drop sets, read from the system's files as root, before.
pub fn groups_of(name: &str, gid: libc::gid_t) -> Vec<libc::gid_t> {
    let c = match CString::new(name) {
        Ok(c) => c,
        Err(_) => return vec![gid],
    };
    let mut count: libc::c_int = 64;
    loop {
        let mut list = vec![0 as libc::gid_t; count as usize];
        let wanted = count;
        let rc = unsafe { libc::getgrouplist(c.as_ptr(), gid, list.as_mut_ptr(), &mut count) };
        if rc >= 0 {
            list.truncate(count as usize);
            return list;
        }
        if count <= wanted {
            count = wanted * 2;
        }
        if count > 65536 {
            return vec![gid];
        }
    }
}

/// A system program, run with nothing of this process's environment. Its failure is a reason.
pub fn run(program: &str, args: &[&str]) -> Result<(), String> {
    let path = ["/usr/sbin", "/sbin", "/usr/bin", "/bin"]
        .iter()
        .map(|dir| format!("{dir}/{program}"))
        .find(|path| Path::new(path).exists());
    let Some(path) = path else {
        return Err(format!("{program} is not on this system"));
    };
    let output = Command::new(&path)
        .args(args)
        .env_clear()
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
        .output()
        .map_err(|err| format!("{program}: {err}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(format!(
            "{program} {}: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

/// The agent's user: found, and checked to be one this helper made — or made now. No login shell, no password, its
/// home its private folder, in `nr-agents` alone. `nr-creds` is the daemon's to grant where the agent's pack allows it
/// (`set_groups`): made in it, an agent kept out of the credentials read them until the grant was narrowed.
pub fn ensure_user(agent: &str, home: &Path) -> Result<User, String> {
    let name = user_of(agent);
    if let Some(user) = lookup_user(&name) {
        if user.gecos != marker(agent) {
            return Err(format!(
                "a user named {name} exists that nouride did not make — remove or rename it"
            ));
        }
        return Ok(user);
    }
    if lookup_group(AGENTS_GROUP).is_none() {
        return Err(format!(
            "this system has no {AGENTS_GROUP} group — run install.sh again"
        ));
    }
    let shell = no_login();
    let home = home.to_string_lossy().into_owned();
    let comment = marker(agent);
    // A number never given to an agent before: one a removed agent's files may still bear somewhere Nouride cannot reach
    // (a drive taken away, a copy) is never anybody's again. Held while the user is made, so two at once take two.
    let (_numbers, uid) = next_uid()?;
    let uid = uid.to_string();
    // Its own group first, under the same number: `useradd --user-group` gives the group the user's number only inside
    // the system accounts' range, and took one from that range for a number outside it, where the next package's group
    // could take it again once the agent was removed.
    // A group of its name left without its user (a helper stopped between the two, `USERGROUPS_ENAB no` at a removal):
    // taken away first, where no member is in it, or `groupadd` refused that id for good.
    if deletable(&name) && lookup_group(&name).is_some() && lookup_user(&name).is_none() && no_members(&name) {
        let _ = run("groupdel", &[&name]);
    }
    let made = run("groupadd", &["--system", "--gid", &uid, &name]).and_then(|()| {
        let made = run(
            "useradd",
            &[
                "--system",
                "--uid",
                &uid,
                "--gid",
                &uid,
                "--no-create-home",
                // Not into lastlog and faillog: /var is read-only to the helper's unit, and an agent never logs in.
                "--no-log-init",
                "--home-dir",
                &home,
                "--shell",
                shell,
                "--comment",
                &comment,
                "--groups",
                AGENTS_GROUP,
                &name,
            ],
        );
        if made.is_err() && lookup_user(&name).is_none() {
            let _ = run("groupdel", &[&name]);
        }
        made
    });
    // Two first commands at once both find no user, and the second `useradd` fails on the one the first made.
    match (made, lookup_user(&name)) {
        (_, Some(user)) if user.gecos == comment => {
            given_uid(&_numbers, user.uid);
            Ok(user)
        }
        (Err(reason), _) => Err(reason),
        (Ok(()), _) => Err(format!("{name} was made and cannot be found")),
    }
}

/// Whether a group of this name may be taken away as an agent's own: never the group every agent is in, nor one an agent
/// is given (the credentials folder's). An agent `creds` had `nr-creds` deleted and made again as its own.
fn deletable(name: &str) -> bool {
    name != AGENTS_GROUP && !GRANTABLE.contains(&name)
}

/// Whether group `name` names no member beside the users it is the own group of.
fn no_members(name: &str) -> bool {
    let Ok(c) = CString::new(name) else { return false };
    unsafe {
        let group = libc::getgrnam(c.as_ptr());
        !group.is_null() && (*(*group).gr_mem).is_null()
    }
}

/// The shell of an account nobody logs in to.
fn no_login() -> &'static str {
    ["/usr/sbin/nologin", "/sbin/nologin", "/bin/false"]
        .into_iter()
        .find(|path| Path::new(path).exists())
        .unwrap_or("/bin/false")
}

/// Where the highest number this helper gave an agent's user is kept, and held while one is made (`next_uid`).
const UIDS: &str = "uids";
/// Agents' numbers: ranges of their own, which no other allocator gives out (systemd's table of ids has both unused). In
/// the system accounts' (100 to 999), the next package's `adduser --system` took a removed agent's number, and with it
/// what that agent left where Nouride cannot reach; and agents used up the few hundred numbers packages need. The first
/// the machine's user namespace holds whole is the agents' (`agent_uids`): above the 16-bit ids, below the subordinate
/// ids a container is given (from 100000 by default); or, in a container given only 65536 ids (an unprivileged LXC's),
/// where no number above 65535 exists, between systemd's greeter users and its dynamic service users. Each number is
/// checked against `/etc/subuid`, `/etc/subgid` and login.defs where it is given.
const AGENT_UIDS: [std::ops::RangeInclusive<u32>; 2] = [65536..=99999, 60706..=61183];

/// The agents' range on this machine: the first of `AGENT_UIDS` that the user namespace's maps (`/proc/self/uid_map`,
/// `gid_map`) hold whole, users and groups alike. None where neither is held.
fn agent_uids(uid_map: &str, gid_map: &str) -> Option<std::ops::RangeInclusive<u32>> {
    AGENT_UIDS
        .iter()
        .find(|range| holds(uid_map, range) && holds(gid_map, range))
        .cloned()
}

/// Whether one line of a user namespace's map (`inside outside count`) holds every id of `range`.
fn holds(map: &str, range: &std::ops::RangeInclusive<u32>) -> bool {
    map.lines().any(|line| {
        let mut parts = line.split_whitespace().map(|part| part.parse::<u64>().ok());
        let (Some(Some(inside)), Some(Some(_)), Some(Some(count))) = (parts.next(), parts.next(), parts.next()) else {
            return false;
        };
        inside <= u64::from(*range.start()) && u64::from(*range.end()) < inside + count
    })
}

/// The number the next agent's user is made under, above every number an agent's user ever had, with the lock that holds
/// it until the user is made.
fn next_uid() -> Result<(std::os::fd::OwnedFd, u32), String> {
    use std::os::fd::{AsRawFd, FromRawFd};
    let state = CString::new(crate::folder_record::STATE).map_err(|err| err.to_string())?;
    if unsafe { libc::mkdir(state.as_ptr(), 0o700) } != 0
        && std::io::Error::last_os_error().kind() != std::io::ErrorKind::AlreadyExists
    {
        return Err(format!("the helper's state: {}", std::io::Error::last_os_error()));
    }
    let path = CString::new(format!("{}/{UIDS}", crate::folder_record::STATE)).map_err(|err| err.to_string())?;
    let fd = unsafe {
        libc::open(
            path.as_ptr(),
            libc::O_RDWR | libc::O_CREAT | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    if fd < 0 {
        return Err(format!(
            "the helper's record of agents' numbers: {}",
            std::io::Error::last_os_error()
        ));
    }
    let fd = unsafe { std::os::fd::OwnedFd::from_raw_fd(fd) };
    if unsafe { libc::flock(fd.as_raw_fd(), libc::LOCK_EX) } != 0 {
        return Err(format!(
            "the helper's record of agents' numbers: {}",
            std::io::Error::last_os_error()
        ));
    }
    let marked = read_marks(&fd);
    let map = |path: &str| std::fs::read_to_string(path).unwrap_or_default();
    let Some(range) = agent_uids(&map("/proc/self/uid_map"), &map("/proc/self/gid_map")) else {
        return Err(format!(
            "this machine's user namespace holds neither {}..={} nor {}..={}, the numbers agents' users are made under",
            AGENT_UIDS[0].start(),
            AGENT_UIDS[0].end(),
            AGENT_UIDS[1].start(),
            AGENT_UIDS[1].end()
        ));
    };
    let logins = crate::folder_rules::login_defs(&std::fs::read_to_string("/etc/login.defs").unwrap_or_default());
    let subordinate = [subordinate("/etc/subuid"), subordinate("/etc/subgid")].concat();
    let free = |uid: u32| {
        !taken(uid)
            && !(logins.uid_min..=logins.uid_max).contains(&uid)
            && !subordinate.iter().any(|range| range.contains(&uid))
    };
    // Above the highest an agent ever had in this range; an agent made by a release before it keeps its system number.
    let kept = marks(&marked)
        .into_iter()
        .filter(|(start, _)| start == range.start())
        .map(|(_, high)| high)
        .max()
        .unwrap_or(0);
    let high = kept.max(highest_agent_uid(&range));
    let mut uid = if range.contains(&high) {
        high + 1
    } else {
        *range.start()
    };
    while range.contains(&uid) && !free(uid) {
        uid += 1;
    }
    if !range.contains(&uid) {
        return Err(none_left(&range, &(logins.uid_min..=logins.uid_max)));
    }
    Ok((fd, uid))
}

/// Why no number is left for another agent's user in `range`: login.defs giving it to people (`people`), where it does,
/// which no number running out would put right.
fn none_left(range: &std::ops::RangeInclusive<u32>, people: &std::ops::RangeInclusive<u32>) -> String {
    if people.contains(range.start()) || people.contains(range.end()) {
        return format!(
            "login.defs gives people's accounts {}..={} (UID_MIN to UID_MAX), over the agents' {}..={}, and an agent's user is never made among them",
            people.start(),
            people.end(),
            range.start(),
            range.end()
        );
    }
    format!(
        "no number is left in {}..={} for another agent's user",
        range.start(),
        range.end()
    )
}

/// The highest number given in each of the agents' ranges, from the record's text: a line `<range's start> <highest>`
/// each. One mark served both: a machine that gave numbers above 65535 and then held only the range below them took the
/// lowest free number there, a removed agent's among them. A bare number, the record before ranges, counts for the
/// range that holds it.
fn marks(text: &str) -> Vec<(u32, u32)> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let first: u32 = parts.next()?.parse().ok()?;
            match parts.next() {
                Some(high) => Some((first, high.parse().ok()?)),
                None => AGENT_UIDS
                    .iter()
                    .find(|range| range.contains(&first))
                    .map(|range| (*range.start(), first)),
            }
        })
        .collect()
}

/// The record's text with `uid` marked in its range where it is the highest given there.
fn marked_with(text: &str, uid: u32) -> String {
    let Some(range) = AGENT_UIDS.iter().find(|range| range.contains(&uid)) else {
        return text.to_string();
    };
    let mut all = marks(text);
    match all.iter_mut().find(|(start, _)| start == range.start()) {
        Some((_, high)) => *high = (*high).max(uid),
        None => all.push((*range.start(), uid)),
    }
    all.iter().map(|(start, high)| format!("{start} {high}\n")).collect()
}

/// The record of agents' numbers as its file holds it.
fn read_marks(fd: &std::os::fd::OwnedFd) -> String {
    use std::os::fd::AsRawFd;
    let mut buf = [0u8; 512];
    let n = unsafe { libc::pread(fd.as_raw_fd(), buf.as_mut_ptr().cast(), buf.len(), 0) };
    String::from_utf8_lossy(&buf[..n.max(0) as usize]).into_owned()
}

/// Written down once a user is made under `uid`, where it is the highest yet in its range.
fn given_uid(fd: &std::os::fd::OwnedFd, uid: u32) {
    use std::os::fd::AsRawFd;
    let text = marked_with(&read_marks(fd), uid);
    unsafe {
        if libc::ftruncate(fd.as_raw_fd(), 0) == 0 {
            libc::pwrite(fd.as_raw_fd(), text.as_ptr().cast(), text.len(), 0);
        }
    }
}

/// The highest number in `range` of an agent's user on this machine now (one this helper marked).
fn highest_agent_uid(range: &std::ops::RangeInclusive<u32>) -> u32 {
    let mut high = 0;
    unsafe {
        libc::setpwent();
        loop {
            let entry = libc::getpwent();
            if entry.is_null() {
                break;
            }
            let gecos = CStr::from_ptr((*entry).pw_gecos).to_string_lossy();
            if gecos.starts_with(&marker("")) && range.contains(&(*entry).pw_uid) {
                high = high.max((*entry).pw_uid);
            }
        }
        libc::endpwent();
    }
    high
}

/// The ranges `/etc/subuid` or `/etc/subgid` gives out (`name:start:count`), none where the file is not there.
fn subordinate(path: &str) -> Vec<std::ops::Range<u32>> {
    std::fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let mut parts = line.trim().split(':').skip(1);
            let start: u32 = parts.next()?.parse().ok()?;
            let count: u32 = parts.next()?.parse().ok()?;
            Some(start..start.saturating_add(count))
        })
        .collect()
}

/// Whether a user or a group has `id` already.
fn taken(id: u32) -> bool {
    unsafe { !libc::getpwuid(id).is_null() || !libc::getgrgid(id).is_null() }
}

/// A removed agent's user whose number is one of the system accounts', kept under `nr-gone-<uid>` with its own group:
/// locked, expired, no shell, in no other group, its comment no longer this helper's mark, so no agent is it again and
/// the number stays taken.
fn tombstone(name: &str, uid: libc::uid_t, gid: libc::gid_t, agent: &str) -> Result<(), String> {
    let kept = format!("nr-gone-{uid}");
    if lookup_group(name) == Some(gid) {
        run("groupmod", &["--new-name", &kept, name])?;
    }
    let comment = format!("nouride removed agent {agent}");
    run(
        "usermod",
        &[
            "--lock",
            "--expiredate",
            "1",
            "--shell",
            no_login(),
            "--groups",
            "",
            "--comment",
            &comment,
            "--login",
            &kept,
            name,
        ],
    )
}

/// What `remove` did, said back to the daemon in one line.
#[derive(Debug, PartialEq, Eq)]
pub enum Removed {
    /// No user of that name: nothing was there to remove.
    Absent,
    /// The user is gone. `left`: entries of its own in the workspace that could not be handed to the service user.
    Gone { left: u64 },
}

/// Whether the user found under an agent's name is this helper's to remove: its uid where it is, None where there is no
/// such user, and a refusal for one that does not carry this helper's mark, or is root or the service user under any
/// mark. A name is not proof: `nr-<agent>` made by an administrator is somebody's account.
fn removable(agent: &str, found: Option<&User>, service_uid: libc::uid_t) -> Result<Option<libc::uid_t>, String> {
    let name = user_of(agent);
    let Some(user) = found else {
        return Ok(None);
    };
    if user.gecos != marker(agent) {
        return Err(format!(
            "a user named {name} exists that nouride did not make, so it is left as it is"
        ));
    }
    if user.uid == 0 || user.uid == service_uid {
        return Err(format!("{name} is uid {}, which this helper never removes", user.uid));
    }
    Ok(Some(user.uid))
}

/// Another account under the same number: `useradd -o` makes one, and everything done to the number is done to it.
fn shares_uid(name: &str, uid: libc::uid_t) -> Option<String> {
    let mut other = None;
    unsafe {
        libc::setpwent();
        loop {
            let entry = libc::getpwent();
            if entry.is_null() {
                break;
            }
            let theirs = CStr::from_ptr((*entry).pw_name).to_string_lossy().into_owned();
            if (*entry).pw_uid == uid && theirs != name {
                other = Some(theirs);
                break;
            }
        }
        libc::endpwent();
    }
    other
}

/// Where `remove` works, and for whom: fixed by the unit and the connection, never taken from the request.
pub struct Removal<'a> {
    pub workspace: &'a Path,
    /// The folders the daemon keeps per agent (`--reads`): `<root>/<agent>` carries the agent's group.
    pub reads: &'a [std::path::PathBuf],
    pub service_uid: libc::uid_t,
    pub service_gid: libc::gid_t,
    /// The daemon's cgroup, where the helper is not in it: the agent's commands run there and nowhere else.
    pub daemon_cgroup: Option<String>,
    /// The folders it was given taken back (`folders::forget`): once its processes are ended, so nothing it runs makes
    /// a file behind the walk, and before its user goes. Its refusal keeps the user.
    pub folders: Option<&'a dyn Fn() -> Result<(), String>>,
}

/// The temporary folders an agent's commands may write in (`serve::landlock_plan`): what it left there is handed over
/// too, its own entries and what is under its own folders.
const TEMPORARY: &[&str] = &["/tmp", "/var/tmp", "/dev/shm"];

/// The agent's user removed, for an agent the daemon has deleted. Only a user this helper made (`removable`), under a
/// number no other account and no process outside the daemon holds. Its processes are ended first (`leave`). Then
/// what is its own, or its own group's, is handed to the service user: in `shared/`, in what is left of its private
/// folder, in the folders the daemon keeps for it, and in the machine's temporary folders, so that a user made later
/// under the same numbers reaches none of it, and an agent made again under the id is given its folder as any folder
/// of the daemon's is (`fsafe::ensure_private`). Then `userdel` takes the user and its own group. Nothing is deleted
/// here: what goes of its files is the daemon's to delete.
pub fn remove_user(agent: &str, at: &Removal) -> Result<Removed, String> {
    // Before anything is looked up, nothing new starts as it, and nothing of it is given (`removing.rs`): looked up
    // first, a command past its check could make the user after `Absent` was decided.
    let alone = crate::removing::removing(agent)?;
    let removed = remove_held(agent, at);
    // Refused or stopped with its user still there (a process outside Nouride, a uid shared): the agent runs as before.
    if removed.is_err() && lookup_user(&user_of(agent)).is_some() {
        alone.failed()?;
    }
    removed
}

fn remove_held(agent: &str, at: &Removal) -> Result<Removed, String> {
    use crate::leave::{self, Handing};
    let name = user_of(agent);
    let found = lookup_user(&name);
    let Some(uid) = removable(agent, found.as_ref(), at.service_uid)? else {
        return Ok(Removed::Absent);
    };
    let gid = found.map_or(libc::gid_t::MAX, |user| user.gid);
    if let Some(other) = shares_uid(&name, uid) {
        return Err(format!("{name} shares uid {uid} with {other}, so it is left as it is"));
    }
    if let Some(pid) = leave::stranger(uid, at.daemon_cgroup.as_deref()) {
        return Err(format!(
            "process {pid} runs as uid {uid} outside Nouride, so {name} is left as it is"
        ));
    }
    leave::end_processes(uid)?;
    if let Some(folders) = at.folders {
        folders()?;
    }
    let handing = Handing {
        uid,
        gid,
        to_uid: at.service_uid,
        to_gid: at.service_gid,
    };
    let mut left = leave::hand_over_at(&at.workspace.join("shared"), handing, true)?;
    left += leave::hand_over_at(&at.workspace.join("private").join(agent), handing, true)?;
    for root in at.reads {
        left += leave::hand_over_at(&root.join(agent), handing, true)?;
    }
    for dir in TEMPORARY {
        // Best effort: a machine without one of them, or with a link there, has nothing of the agent's to hand over.
        left += leave::hand_over_at(Path::new(dir), handing, false).unwrap_or(0);
    }
    // An agent made before agents had numbers of their own holds one of the system accounts': given back, the next
    // package's `adduser --system` took it, with what the agent left where Nouride cannot reach. Such a user is kept,
    // its number with it, as an account nothing runs as (`tombstone`). One in the agents' range goes: no other
    // allocator gives those numbers out.
    let ours = AGENT_UIDS.iter().any(|range| range.contains(&uid));
    let leave = || {
        if ours {
            run("userdel", &[&name])
        } else {
            tombstone(&name, uid, gid, agent)
        }
    };
    // A process just killed may not be reaped yet, and `userdel` then says the user is busy: asked again, shortly.
    let mut gone = leave();
    for _ in 0..5 {
        if gone.is_ok() || lookup_user(&name).is_none() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
        gone = leave();
    }
    if lookup_user(&name).is_some() {
        return Err(gone
            .err()
            .unwrap_or_else(|| format!("{name} was removed and is still there")));
    }
    // Its own group, where `userdel` left it (`USERGROUPS_ENAB no`): gone with it, so the id is made again cleanly.
    if ours && deletable(&name) && lookup_group(&name) == Some(gid) && no_members(&name) {
        let _ = run("groupdel", &[&name]);
    }
    Ok(Removed::Gone { left })
}

/// The agent's groups: `nr-agents`, and of what may be granted, exactly `wanted`. Anything else asked for is refused —
/// the service group, root's, any group of the system's.
pub fn set_groups(agent: &str, wanted: &[String]) -> Result<(), String> {
    let name = user_of(agent);
    let user =
        lookup_user(&name).ok_or_else(|| format!("{name} does not exist yet — it is made at its first command"))?;
    if user.gecos != marker(agent) {
        return Err(format!("a user named {name} exists that nouride did not make"));
    }
    let mut groups = vec![AGENTS_GROUP.to_string()];
    for group in wanted {
        if group == AGENTS_GROUP {
            continue;
        }
        if !GRANTABLE.contains(&group.as_str()) {
            return Err(format!(
                "{group} is not a group this helper hands out — only {}",
                GRANTABLE.join(", ")
            ));
        }
        if lookup_group(group).is_none() {
            return Err(format!("this system has no {group} group — run install.sh again"));
        }
        groups.push(group.clone());
    }
    run("usermod", &["-G", &groups.join(","), &name])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(uid: libc::uid_t, gecos: &str) -> User {
        User {
            uid,
            gid: uid,
            gecos: gecos.into(),
        }
    }

    #[test]
    fn the_groups_agents_are_given_are_never_taken_away_as_an_agents_own() {
        assert!(!deletable(AGENTS_GROUP));
        assert!(!deletable(CREDS_GROUP));
        assert!(deletable("nr-nouva"));
    }

    #[test]
    fn each_range_keeps_its_own_highest_number() {
        assert_eq!(
            marks("65536 70000\n60706 60710\n"),
            vec![(65536, 70000), (60706, 60710)]
        );
        // The record before ranges: a bare number, for the range that holds it.
        assert_eq!(marks("70001\n"), vec![(65536, 70001)]);
        // Only the range below 65536 held now: its own mark is written beside the other's, never under it.
        assert_eq!(marked_with("65536 70000\n", 60707), "65536 70000\n60706 60707\n");
        assert_eq!(
            marked_with("65536 70000\n60706 60710\n", 60708),
            "65536 70000\n60706 60710\n"
        );
        assert_eq!(marked_with("", 65540), "65536 65540\n");
    }

    #[test]
    fn a_range_login_defs_gives_to_people_is_said_as_such() {
        assert!(
            none_left(&(65536..=99999), &(1000..=99999)).starts_with("login.defs gives people's accounts 1000..=99999")
        );
        assert_eq!(
            none_left(&(65536..=99999), &(1000..=60000)),
            "no number is left in 65536..=99999 for another agent's user"
        );
    }

    #[test]
    fn the_agents_range_is_the_first_the_user_namespace_holds_whole() {
        // The machine's own namespace: every id.
        let all = "         0          0 4294967295\n";
        assert_eq!(agent_uids(all, all), Some(65536..=99999));
        // An unprivileged LXC's 65536 ids: nothing above 65535, so the range below it.
        let lxc = "         0     100000      65536\n";
        assert_eq!(agent_uids(lxc, lxc), Some(60706..=61183));
        // Users mapped wide, groups not: the groups decide, as the user's own group takes its number.
        assert_eq!(agent_uids(all, lxc), Some(60706..=61183));
        // Held only across two lines, or in part: not held. A map that holds neither: none.
        let split = "0 100000 80000\n80000 300000 50000\n";
        assert_eq!(agent_uids(split, split), Some(60706..=61183));
        assert_eq!(agent_uids("0 100000 61000\n", "0 100000 61000\n"), None);
        assert_eq!(agent_uids("", ""), None);
    }

    #[test]
    fn only_a_user_this_helper_made_is_removed() {
        const SERVICE: libc::uid_t = 990;
        // Its own: the mark it writes at `useradd`, for this agent.
        assert_eq!(
            removable("nouva", Some(&user(1001, "nouride agent nouva")), SERVICE),
            Ok(Some(1001))
        );
        // Nobody of that name: nothing to remove, and not a refusal.
        assert_eq!(removable("nouva", None, SERVICE), Ok(None));
        // Somebody else's account under the agent's name: no mark, another agent's mark, a mark with more after it.
        for gecos in [
            "",
            "Nouva,,,",
            "nouride agent nix",
            "nouride agent nouva2",
            "x nouride agent nouva",
        ] {
            let refused = removable("nouva", Some(&user(1001, gecos)), SERVICE).unwrap_err();
            assert_eq!(
                refused,
                "a user named nr-nouva exists that nouride did not make, so it is left as it is"
            );
        }
        // Root and the service user, whatever their comment says.
        assert_eq!(
            removable("nouva", Some(&user(0, "nouride agent nouva")), SERVICE).unwrap_err(),
            "nr-nouva is uid 0, which this helper never removes"
        );
        assert_eq!(
            removable("nouva", Some(&user(SERVICE, "nouride agent nouva")), SERVICE).unwrap_err(),
            "nr-nouva is uid 990, which this helper never removes"
        );
    }

    #[test]
    fn an_agent_with_no_user_is_absent_and_nothing_is_touched() {
        // No such user on any machine these tests run on: found absent before a process or a file is looked at.
        let at = Removal {
            workspace: Path::new("/nonexistent/nouride-run-test/workspace"),
            reads: &[],
            service_uid: 990,
            service_gid: 990,
            daemon_cgroup: None,
            folders: None,
        };
        let removed = remove_user("zz-no-such-agent-0841", &at);
        // The agent's lock is in the helper's state, root's: anybody else is refused there, before any lookup.
        if unsafe { libc::geteuid() } != 0 {
            let refused = removed.unwrap_err();
            assert!(
                refused.starts_with("the helper's lock for zz-no-such-agent-0841: "),
                "{refused}"
            );
            return;
        }
        assert_eq!(removed, Ok(Removed::Absent));
    }

    #[test]
    fn a_process_of_the_user_outside_the_daemons_cgroup_keeps_the_user() {
        use std::os::unix::process::CommandExt;
        // As root alone, where these tests have a machine of their own: it makes a user and runs a process as it.
        if unsafe { libc::geteuid() } != 0 {
            return;
        }
        if lookup_group(AGENTS_GROUP).is_none() {
            run("groupadd", &["--system", AGENTS_GROUP]).unwrap();
        }
        let agent = "zz-outside-cgroup";
        let name = user_of(agent);
        let user = ensure_user(agent, Path::new("/nonexistent/nouride-run-test/home")).unwrap();
        let mut running = Command::new("sleep")
            .arg("600")
            .uid(user.uid)
            .gid(user.gid)
            .spawn()
            .unwrap();
        // The daemon's cgroup is one this process is not in, so what runs as the user here is somebody else's.
        let at = Removal {
            workspace: Path::new("/nonexistent/nouride-run-test/workspace"),
            reads: &[],
            service_uid: 990,
            service_gid: 990,
            daemon_cgroup: Some("/nouride-run-test/another-cgroup".into()),
            folders: None,
        };
        let refused = remove_user(agent, &at);
        let still_runs = running.try_wait().unwrap().is_none();
        let still_there = lookup_user(&name).is_some();
        let _ = running.kill();
        let _ = running.wait();
        let _ = run("userdel", &[&name]);
        assert_eq!(
            refused,
            Err(format!(
                "process {} runs as uid {} outside Nouride, so {name} is left as it is",
                running.id(),
                user.uid
            ))
        );
        assert!(still_runs, "its process was left running");
        assert!(still_there, "the user was left");
    }
}
