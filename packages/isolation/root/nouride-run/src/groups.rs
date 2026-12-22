//! An agent's groups: this helper gives and takes back the ones that are Nouride's to give, one at a time, and leaves
//! every other group the agent's user is in as it found it.
//!
//! Nouride's own are `nr-agents`, always, and `nr-creds`, exactly when granted. The machine's groups an agent's config
//! lists (`docker`, say) are given too, written down per agent in the helper's state, and taken back once off the
//! list. A group no list ever held is never taken away: an administrator gave it by hand. Setting the whole list at
//! once (`usermod -G`) took such a group from an agent at the first start after an update. One group goes whoever
//! gave it: the daemon's own, which reads its secrets and its database.

use crate::account::{group_name, groups_of, lookup_group, lookup_user, marker, run, AGENTS_GROUP, CREDS_GROUP};
use crate::folder_record::STATE;
use crate::fsafe::{check, cstr};
use crate::request::{user_of, valid_agent};
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};

/// Where the machine's groups given to each agent are written down, a file an agent.
const DIR: &str = "groups";
/// The groups that administer a machine: never an agent's, whatever asks. Not a rule on a group's number: the groups
/// worth giving an agent (`docker`, `video`, `dialout`) have a system number too.
const NEVER: &[&str] = &["root", "sudo", "wheel", "adm", "shadow"];
/// Nouride's own groups all start so (`nr-agents`, `nr-creds`, each agent's `nr-<id>`): given by this helper's own
/// rules and never by name. Another agent's group reads that agent's folders.
const OWN_PREFIX: &str = "nr-";
/// More groups than any agent is given: a request is held to it.
const MAX_GROUPS: usize = 32;

/// What is known of the machine and the agent's user when a change is decided.
struct Machine<'a> {
    /// A group's number, none where the machine has no group of that name.
    gid_of: &'a dyn Fn(&str) -> Option<libc::gid_t>,
    /// The groups the user is in beside its own.
    member: &'a [libc::gid_t],
    /// The group the daemon runs as.
    service_gid: libc::gid_t,
    /// The machine's groups this helper gave the agent before.
    recorded: &'a [String],
}

/// What `set_groups` does to one user's groups.
#[derive(Debug, Default, PartialEq, Eq)]
struct Change {
    add: Vec<String>,
    remove: Vec<String>,
    /// The daemon's own group is taken away: by its number, as its name is the machine's to say.
    leave_service: bool,
    /// The machine's groups the agent holds by its config once this is done.
    record: Vec<String>,
    /// Why each group asked for was not given.
    refused: Vec<String>,
}

/// A name `gpasswd` is handed as one argument and the record keeps as one line.
fn valid_name(group: &str) -> bool {
    let bytes = group.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 32
        && (bytes[0].is_ascii_alphanumeric() || bytes[0] == b'_')
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || matches!(*b, b'_' | b'-' | b'.'))
}

/// Why a machine's group is not given to an agent, or none where it may be.
fn refusal(group: &str, machine: &Machine) -> Option<String> {
    if !valid_name(group) {
        return Some(format!("{group:?} is not a group's name"));
    }
    if NEVER.contains(&group) {
        return Some(format!(
            "{group} is a group that administers this machine, and is never given to an agent"
        ));
    }
    if group.starts_with(OWN_PREFIX) {
        return Some(format!(
            "{group} is one of Nouride's own groups, which it gives by its own rules and never by name"
        ));
    }
    match (machine.gid_of)(group) {
        None => Some(format!("this machine has no group named {group}")),
        Some(0) => Some(format!(
            "{group} is root's group under another name, and is never given to an agent"
        )),
        Some(gid) if gid == machine.service_gid => Some(format!(
            "{group} is the group the daemon runs as, and an agent in it reads Nouride's secrets and its database"
        )),
        Some(_) => None,
    }
}

/// What to give and what to take back so that the user holds `nr-agents`, `nr-creds` exactly when `wanted` names it,
/// and each of the machine's groups `wanted` names and nothing refuses. Only what was given by an earlier list is
/// taken back; a group asked for and refused is said, and the rest is done all the same, so a mistyped name never
/// leaves an agent kept out of the credentials reading them.
fn change(wanted: &[String], machine: &Machine) -> Result<Change, String> {
    if wanted.len() > MAX_GROUPS {
        return Err(format!("more than {MAX_GROUPS} groups for one agent"));
    }
    let agents = (machine.gid_of)(AGENTS_GROUP)
        .ok_or_else(|| format!("this system has no {AGENTS_GROUP} group — run install.sh again"))?;
    let within = |gid: libc::gid_t| machine.member.contains(&gid);
    let mut change = Change::default();
    if !within(agents) {
        change.add.push(AGENTS_GROUP.into());
    }
    let granted = wanted.iter().any(|group| group == CREDS_GROUP);
    match (machine.gid_of)(CREDS_GROUP) {
        Some(creds) if granted && !within(creds) => change.add.push(CREDS_GROUP.into()),
        Some(creds) if !granted && within(creds) => change.remove.push(CREDS_GROUP.into()),
        None if granted => change
            .refused
            .push(format!("this system has no {CREDS_GROUP} group — run install.sh again")),
        _ => {}
    }
    for group in wanted {
        if group == AGENTS_GROUP || group == CREDS_GROUP || change.record.contains(group) {
            continue;
        }
        match refusal(group, machine) {
            Some(why) if change.refused.contains(&why) => {}
            Some(why) => change.refused.push(why),
            None => {
                if (machine.gid_of)(group).is_some_and(|gid| !within(gid)) {
                    change.add.push(group.clone());
                }
                change.record.push(group.clone());
            }
        }
    }
    for group in machine.recorded {
        let given = !group.starts_with(OWN_PREFIX) && (machine.gid_of)(group).is_some_and(within);
        if given && !change.record.contains(group) {
            change.remove.push(group.clone());
        }
    }
    change.leave_service = machine.service_gid != agents && within(machine.service_gid);
    Ok(change)
}

/// One agent's record, held alone while its groups change: two changes at once (a start and a reload) each read it
/// before the other wrote.
struct Record {
    fd: OwnedFd,
}

impl Record {
    /// `<state>/groups/<agent>`, made where it is not, no link followed.
    fn open(state: &str, agent: &str) -> io::Result<Record> {
        for dir in [state.to_string(), format!("{state}/{DIR}")] {
            let c = cstr(dir.as_bytes())?;
            if let Err(err) = check(unsafe { libc::mkdir(c.as_ptr(), 0o700) }) {
                if err.kind() != io::ErrorKind::AlreadyExists {
                    return Err(err);
                }
            }
        }
        let c = cstr(format!("{state}/{DIR}/{agent}").as_bytes())?;
        let fd = unsafe {
            libc::open(
                c.as_ptr(),
                libc::O_RDWR | libc::O_CREAT | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600,
            )
        };
        let fd = unsafe { OwnedFd::from_raw_fd(check(fd)?) };
        check(unsafe { libc::flock(fd.as_raw_fd(), libc::LOCK_EX) })?;
        Ok(Record { fd })
    }

    /// The groups it holds, a line each.
    fn read(&self) -> Vec<String> {
        let mut buf = [0u8; 4096];
        let n = unsafe { libc::pread(self.fd.as_raw_fd(), buf.as_mut_ptr().cast(), buf.len(), 0) };
        String::from_utf8_lossy(&buf[..n.max(0) as usize])
            .lines()
            .filter(|line| valid_name(line))
            .map(str::to_string)
            .collect()
    }

    fn write(&self, groups: &[String]) -> io::Result<()> {
        let text: String = groups.iter().map(|group| format!("{group}\n")).collect();
        check(unsafe { libc::ftruncate(self.fd.as_raw_fd(), 0) })?;
        let n = unsafe { libc::pwrite(self.fd.as_raw_fd(), text.as_ptr().cast(), text.len(), 0) };
        if n != text.len() as isize {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

/// A removed agent's record goes with its user: one made again under the id starts with nothing given.
pub fn forget(agent: &str) {
    if let Ok(c) = cstr(format!("{STATE}/{DIR}/{agent}").as_bytes()) {
        unsafe { libc::unlink(c.as_ptr()) };
    }
}

/// The agent's groups brought to what `wanted` names (`change`), each given or taken back by itself, so that a group
/// this helper never gave stays. `service_gid` is the group the daemon runs as. A group refused is the reason this
/// returns, after everything else is done.
pub fn set_groups(agent: &str, wanted: &[String], service_gid: libc::gid_t) -> Result<(), String> {
    if !valid_agent(agent) {
        return Err(format!("{agent:?} is no agent's id"));
    }
    let name = user_of(agent);
    let user =
        lookup_user(&name).ok_or_else(|| format!("{name} does not exist yet — it is made at its first command"))?;
    if user.gecos != marker(agent) {
        return Err(format!("a user named {name} exists that nouride did not make"));
    }
    let kept = |err: io::Error| format!("the helper's record of {agent}'s groups: {err}");
    let record = Record::open(STATE, agent).map_err(kept)?;
    let recorded = record.read();
    let member: Vec<libc::gid_t> = groups_of(&name, user.gid)
        .into_iter()
        .filter(|gid| *gid != user.gid)
        .collect();
    let change = change(
        wanted,
        &Machine {
            gid_of: &lookup_group,
            member: &member,
            service_gid,
            recorded: &recorded,
        },
    )?;
    // Written down before it is given: stopped between the two, the helper would leave a group nothing takes back.
    let mut both = recorded.clone();
    both.extend(change.record.iter().filter(|group| !recorded.contains(group)).cloned());
    record.write(&both).map_err(kept)?;
    if change.leave_service {
        if let Some(service) = group_name(service_gid) {
            run("gpasswd", &["-d", &name, &service])?;
        }
    }
    for group in &change.remove {
        run("gpasswd", &["-d", &name, group])?;
    }
    for group in &change.add {
        run("gpasswd", &["-a", &name, group])?;
    }
    record.write(&change.record).map_err(kept)?;
    if change.refused.is_empty() {
        Ok(())
    } else {
        Err(change.refused.join("; "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AGENTS: libc::gid_t = 988;
    const CREDS: libc::gid_t = 987;
    const SERVICE: libc::gid_t = 990;
    const DOCKER: libc::gid_t = 995;
    const VIDEO: libc::gid_t = 44;

    /// A machine with Nouride's groups, the daemon's, the administrators', and two worth giving.
    fn gid_of(name: &str) -> Option<libc::gid_t> {
        match name {
            "nr-agents" => Some(AGENTS),
            "nr-creds" => Some(CREDS),
            "nr-nouva" => Some(60706),
            "nouride" => Some(SERVICE),
            "root" | "toor" => Some(0),
            "sudo" => Some(27),
            "wheel" => Some(10),
            "adm" => Some(4),
            "shadow" => Some(42),
            "docker" => Some(DOCKER),
            "video" => Some(VIDEO),
            _ => None,
        }
    }

    fn decide(wanted: &[&str], member: &[libc::gid_t], recorded: &[&str]) -> Change {
        let wanted: Vec<String> = wanted.iter().map(|group| group.to_string()).collect();
        let recorded: Vec<String> = recorded.iter().map(|group| group.to_string()).collect();
        change(
            &wanted,
            &Machine {
                gid_of: &gid_of,
                member,
                service_gid: SERVICE,
                recorded: &recorded,
            },
        )
        .unwrap()
    }

    #[test]
    fn a_group_given_by_hand_stays() {
        // In `docker` by an administrator's hand, and nothing lists it: nothing is taken away.
        assert_eq!(decide(&["nr-creds"], &[AGENTS, CREDS, DOCKER], &[]), Change::default());
        assert_eq!(decide(&[], &[AGENTS, DOCKER], &[]), Change::default());
        // A new user, in nothing: given `nr-agents`, and that alone.
        assert_eq!(decide(&[], &[], &[]).add, vec!["nr-agents"]);
    }

    #[test]
    fn the_credentials_follow_the_grant_and_a_group_given_by_hand_stays_both_times() {
        let granted = decide(&["nr-creds"], &[AGENTS, DOCKER], &[]);
        assert_eq!((granted.add, granted.remove), (vec!["nr-creds".to_string()], vec![]));
        let narrowed = decide(&[], &[AGENTS, CREDS, DOCKER], &[]);
        assert_eq!((narrowed.add, narrowed.remove), (vec![], vec!["nr-creds".to_string()]));
    }

    #[test]
    fn the_daemons_own_group_is_taken_away_whoever_gave_it() {
        assert!(decide(&[], &[AGENTS, SERVICE, DOCKER], &[]).leave_service);
        assert!(!decide(&[], &[AGENTS, DOCKER], &[]).leave_service);
        // Nothing else goes with it.
        assert_eq!(
            decide(&[], &[AGENTS, SERVICE, DOCKER], &[]).remove,
            Vec::<String>::new()
        );
    }

    #[test]
    fn a_listed_group_is_given_and_taken_back_once_off_the_list_while_one_given_by_hand_stays() {
        let listed = decide(&["nr-creds", "docker"], &[AGENTS, CREDS, VIDEO], &[]);
        assert_eq!(listed.add, vec!["docker"]);
        assert_eq!(listed.record, vec!["docker"]);
        assert_eq!(listed.remove, Vec::<String>::new());
        // Still listed, and held: nothing to do, and it stays written down.
        let held = decide(&["nr-creds", "docker"], &[AGENTS, CREDS, VIDEO, DOCKER], &["docker"]);
        assert_eq!(
            (held.add, held.remove, held.record),
            (vec![], vec![], vec!["docker".to_string()])
        );
        // Off the list: taken back. `video`, which no list held, is not.
        let off = decide(&["nr-creds"], &[AGENTS, CREDS, VIDEO, DOCKER], &["docker"]);
        assert_eq!(off.remove, vec!["docker"]);
        assert_eq!(off.record, Vec::<String>::new());
        // Listed while already held by hand: Nouride's from then on, and taken back once off the list.
        let taken_over = decide(&["docker"], &[AGENTS, DOCKER], &[]);
        assert_eq!(
            (taken_over.add, taken_over.record),
            (vec![], vec!["docker".to_string()])
        );
    }

    #[test]
    fn a_record_never_takes_away_one_of_nourides_own_groups() {
        let odd = decide(&["nr-creds"], &[AGENTS, CREDS], &["nr-agents", "nr-creds"]);
        assert_eq!(odd, Change::default());
    }

    #[test]
    fn each_group_never_given_is_refused_and_the_rest_is_done() {
        for (name, says) in [
            ("root", "administers this machine"),
            ("sudo", "administers this machine"),
            ("wheel", "administers this machine"),
            ("adm", "administers this machine"),
            ("shadow", "administers this machine"),
            ("toor", "root's group under another name"),
            ("nouride", "the group the daemon runs as"),
            ("nr-nouva", "one of Nouride's own groups"),
            ("lxd", "this machine has no group named lxd"),
            ("-d", "is not a group's name"),
            ("a,b", "is not a group's name"),
            ("", "is not a group's name"),
        ] {
            let change = decide(&[name, "nr-creds", "docker"], &[AGENTS], &[]);
            assert_eq!(change.refused.len(), 1, "{name}");
            assert!(change.refused[0].contains(says), "{name}: {}", change.refused[0]);
            // The grant and the group beside it are given all the same, and the refused one is nowhere.
            assert_eq!(change.add, vec!["nr-creds", "docker"], "{name}");
            assert_eq!(change.record, vec!["docker"], "{name}");
        }
        // Asked for twice: said once.
        assert_eq!(decide(&["sudo", "sudo"], &[AGENTS], &[]).refused.len(), 1);
    }

    #[test]
    fn a_machine_without_the_agents_group_is_said_and_nothing_is_decided() {
        let none = |_: &str| None;
        let refused = change(
            &[],
            &Machine {
                gid_of: &none,
                member: &[],
                service_gid: SERVICE,
                recorded: &[],
            },
        );
        assert_eq!(
            refused.unwrap_err(),
            "this system has no nr-agents group — run install.sh again"
        );
    }

    #[test]
    fn the_record_keeps_what_was_written_and_only_names() {
        let state = std::env::temp_dir().join(format!("nouride-run-groups-{}", std::process::id()));
        let state = state.to_str().unwrap().to_string();
        let record = Record::open(&state, "gamma").unwrap();
        assert_eq!(record.read(), Vec::<String>::new());
        record.write(&["docker".into(), "video".into()]).unwrap();
        assert_eq!(record.read(), vec!["docker", "video"]);
        // Shorter than what was there: nothing of the longer text is left behind it.
        record.write(&["kvm".into()]).unwrap();
        assert_eq!(record.read(), vec!["kvm"]);
        std::fs::write(format!("{state}/{DIR}/gamma"), "kvm\n-d\n\na,b\n").unwrap();
        assert_eq!(record.read(), vec!["kvm"]);
        std::fs::remove_dir_all(&state).unwrap();
    }
}
