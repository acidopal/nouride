//! Which folders an agent may be given (`folders.rs`), decided on the path as it resolved, before anything is opened.
//! Each refusal is one sentence a person reads, with the one way on where there is one.

use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::path::{Component, Path, PathBuf};

/// The system's own folders, and everything in them.
const SYSTEM: &[&str] = &[
    "/bin",
    "/boot",
    "/dev",
    "/etc",
    "/lib",
    "/lib32",
    "/lib64",
    "/libx32",
    "/lost+found",
    "/proc",
    "/root",
    "/run",
    "/sbin",
    "/snap",
    "/sys",
    "/tmp",
    "/usr",
    "/var/lib/nouride-run",
    "/var/tmp",
];
/// Folders that hold everyone's: refused themselves; a folder inside one is given.
const SHARED: &[&str] = &["/home", "/media", "/mnt", "/opt", "/srv", "/var", "/var/lib"];
/// Credential folders, by their names: refused as the folder or above it, and left out of a walk that meets one.
const KEYS: &[&[&str]] = &[
    &[".ssh"],
    &[".gnupg"],
    &[".aws"],
    &[".kube"],
    &[".docker"],
    &[".password-store"],
    &[".config", "gh"],
    &[".local", "share", "keyrings"],
];
/// What `/etc/login.defs` says of people's accounts and new files: the ids `useradd` gives people, and the umask.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Defs {
    pub uid_min: u32,
    pub uid_max: u32,
    pub umask: u32,
}

/// `login.defs` read; its own defaults where it says nothing (1000 to 60000, 022).
pub fn login_defs(text: &str) -> Defs {
    let mut defs = Defs {
        uid_min: 1000,
        uid_max: 60000,
        umask: 0o022,
    };
    for line in text.lines().map(str::trim).filter(|line| !line.starts_with('#')) {
        let mut words = line.split_whitespace();
        match (words.next(), words.next()) {
            (Some("UID_MIN"), Some(n)) => defs.uid_min = n.parse().unwrap_or(defs.uid_min),
            (Some("UID_MAX"), Some(n)) => defs.uid_max = n.parse().unwrap_or(defs.uid_max),
            (Some("UMASK"), Some(n)) => defs.umask = u32::from_str_radix(n, 8).unwrap_or(defs.umask) & 0o777,
            _ => {}
        }
    }
    defs
}

/// Whose a folder is: its owner's id, name, and the comment its account carries.
pub struct Owner<'a> {
    pub uid: u32,
    pub name: &'a str,
    pub gecos: &'a str,
}

/// Why a folder of this owner's is never given, or None: only a person's, never root's, the system's, Nouride's own
/// user's or an agent's. Given as root, a folder of root's would have been rights on files root runs.
pub fn owner_refused(path: &Path, owner: &Owner, service_uid: Option<u32>, defs: Defs) -> Option<String> {
    let shown = path.display();
    if Some(owner.uid) == service_uid {
        return Some(format!("{shown} is Nouride's own user's: no agent is given it."));
    }
    if let Some(agent) = owner.gecos.strip_prefix("nouride agent ") {
        return Some(format!(
            "{shown} is agent {agent}'s: no agent is given another agent's folder."
        ));
    }
    if owner.uid == 0 {
        return Some(format!(
            "{shown} is root's: no agent is given a folder of root's. Name a folder a person owns."
        ));
    }
    if owner.uid < defs.uid_min || owner.uid > defs.uid_max {
        return Some(format!(
            "{shown} is {}'s, an account of the system's: no agent is given it. Name a folder a person owns.",
            owner.name
        ));
    }
    None
}

/// What the refusals are read against: the user database's homes, Nouride's own folder, and the agent's own.
pub struct Rules<'a> {
    pub defs: Defs,
    /// Each account's name, uid and home.
    pub homes: &'a [(String, u32, PathBuf)],
    /// `.nouride`, which no agent is given.
    pub nouride: &'a Path,
    /// The agent's own folders: `shared/` and `private/<agent>`.
    pub own: &'a [PathBuf],
}

/// `path` is `dir` or inside it, by whole components.
pub fn inside(path: &Path, dir: &Path) -> bool {
    path.starts_with(dir)
}

/// The credential folder `path` is in or is, as its names: `.ssh`, `.config/gh`.
pub fn key_in(path: &Path) -> Option<String> {
    let names: Vec<&OsStr> = path
        .components()
        .filter_map(|component| match component {
            Component::Normal(name) => Some(name),
            _ => None,
        })
        .collect();
    KEYS.iter().find_map(|key| {
        names
            .windows(key.len())
            .any(|window| {
                window
                    .iter()
                    .zip(key.iter())
                    .all(|(name, want)| name.as_bytes() == want.as_bytes())
            })
            .then(|| key.join("/"))
    })
}

/// Whether a folder is one of those that hold everyone's, or the root: where looking for a repository stops.
pub fn holds_everyone(path: &Path) -> bool {
    path == Path::new("/") || SHARED.iter().any(|dir| path == Path::new(dir))
}

/// Any account's whole home, a person's or the system's: never given, and never looked above for a repository.
pub fn home_of<'a>(path: &Path, rules: &'a Rules) -> Option<&'a str> {
    rules
        .homes
        .iter()
        .find(|(_, _, home)| home == path && home != Path::new("/"))
        .map(|(name, _, _)| name.as_str())
}

/// The folder at the top of an account's home that `path` is, or is in, whose files run as that account, with its name:
/// a hidden one (`.config/git/config`'s hooks, `.local/bin` on its PATH, `.config/autostart`), or `bin`, which Debian's
/// `.profile` puts first on its PATH. Written by an agent, its code would run as that person.
pub fn runs_as<'a>(path: &Path, rules: &'a Rules) -> Option<(&'a str, String)> {
    rules.homes.iter().find_map(|(name, _, home)| {
        if home == Path::new("/") {
            return None;
        }
        let first = path.strip_prefix(home).ok()?.components().next()?;
        match first {
            Component::Normal(top) if top.as_bytes().starts_with(b".") || top.as_bytes() == b"bin" => {
                Some((name.as_str(), top.to_string_lossy().into_owned()))
            }
            _ => None,
        }
    })
}

/// Why `path` is not given to an agent, in a sentence; None where nothing here stands in the way.
pub fn refused(path: &Path, rules: &Rules) -> Option<String> {
    let shown = path.display();
    if path == Path::new("/") {
        return Some("/ is the whole machine: name the folder the agent needs.".into());
    }
    if SHARED.iter().any(|dir| path == Path::new(dir)) {
        return Some(format!(
            "{shown} holds everyone's folders: name the folder inside it the agent needs."
        ));
    }
    if rules.own.iter().any(|own| inside(path, own)) {
        return Some(format!("{shown} is already the agent's own."));
    }
    if inside(path, rules.nouride) {
        return Some(format!("{shown} is Nouride's own: no agent is given it."));
    }
    if inside(rules.nouride, path) {
        return Some(format!(
            "{shown} holds Nouride's own folder: name a folder inside it that does not."
        ));
    }
    if let Some(name) = home_of(path, rules) {
        return Some(format!(
            "{shown} is {name}'s whole home: name the folder inside it the agent needs."
        ));
    }
    if SYSTEM.iter().any(|dir| inside(path, Path::new(dir))) {
        return Some(format!("{shown} is the system's own: no agent is given it."));
    }
    let people = |uid: u32| uid == 0 || (rules.defs.uid_min..=rules.defs.uid_max).contains(&uid);
    let person = rules
        .homes
        .iter()
        .find(|(_, uid, home)| people(*uid) && home != Path::new("/") && home != path && inside(home, path));
    if let Some((name, _, _)) = person {
        return Some(format!("{shown} holds {name}'s home: name a folder inside it."));
    }
    if let Some(key) = key_in(path) {
        return Some(format!(
            "{shown} holds keys ({key}): no agent is given a credential folder."
        ));
    }
    if let Some((name, top)) = runs_as(path, rules) {
        return Some(format!(
            "{shown} holds what runs as {name} ({top}): no agent is given it. Name a project folder."
        ));
    }
    None
}

/// Whether a path can be written into a unit's `ReadWritePaths=` as it is: no space, quote, specifier or escape.
pub fn unit_safe(path: &Path) -> bool {
    path.as_os_str()
        .as_bytes()
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || b"/._-+@=,:~".contains(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules_with<'a>(homes: &'a [(String, u32, PathBuf)], own: &'a [PathBuf]) -> Rules<'a> {
        Rules {
            defs: login_defs(""),
            homes,
            nouride: Path::new("/srv/nouride/.nouride"),
            own,
        }
    }

    fn homes() -> Vec<(String, u32, PathBuf)> {
        vec![
            ("root".into(), 0, "/root".into()),
            ("tester".into(), 1000, "/home/tester".into()),
            ("nouride".into(), 998, "/srv/nouride".into()),
            ("www-data".into(), 33, "/var/www".into()),
            ("nobody".into(), 65534, "/nonexistent".into()),
            ("peb".into(), 1001, "/data/people/peb".into()),
        ]
    }

    #[test]
    fn a_persons_project_folder_is_given_and_what_holds_it_is_not() {
        let homes = homes();
        let own = vec![
            PathBuf::from("/srv/nouride/.nouride/workspace/shared"),
            PathBuf::from("/srv/nouride/.nouride/workspace/private/nouva"),
        ];
        let rules = rules_with(&homes, &own);
        for ok in [
            "/home/tester/projects",
            "/srv/data",
            "/mnt/nas/photos",
            "/var/www/site",
            "/opt/projects",
            "/home/shared",
            "/media/tester/usb",
        ] {
            assert_eq!(refused(Path::new(ok), &rules), None, "{ok}");
        }
        let said = |path: &str| refused(Path::new(path), &rules).unwrap();
        assert_eq!(said("/"), "/ is the whole machine: name the folder the agent needs.");
        assert_eq!(
            said("/home/tester"),
            "/home/tester is tester's whole home: name the folder inside it the agent needs."
        );
        assert_eq!(
            said("/root"),
            "/root is root's whole home: name the folder inside it the agent needs."
        );
        assert_eq!(
            said("/root/notes"),
            "/root/notes is the system's own: no agent is given it."
        );
        for system in [
            "/etc",
            "/etc/nouride",
            "/usr/local/bin",
            "/var/lib/nouride-run",
            "/tmp/x",
            "/proc/1",
            "/boot",
        ] {
            assert!(
                said(system).ends_with("is the system's own: no agent is given it."),
                "{system}"
            );
        }
        for shared in ["/home", "/srv", "/mnt", "/media", "/opt", "/var", "/var/lib"] {
            assert_eq!(
                said(shared),
                format!("{shared} holds everyone's folders: name the folder inside it the agent needs.")
            );
        }
        assert_eq!(
            said("/srv/nouride/.nouride/workspace/private/nouva/x"),
            "/srv/nouride/.nouride/workspace/private/nouva/x is already the agent's own."
        );
        assert_eq!(
            said("/srv/nouride/.nouride/workspace/private/nix"),
            "/srv/nouride/.nouride/workspace/private/nix is Nouride's own: no agent is given it."
        );
        assert_eq!(
            said("/srv/nouride/.nouride/data"),
            "/srv/nouride/.nouride/data is Nouride's own: no agent is given it."
        );
        assert_eq!(
            said("/srv/nouride"),
            "/srv/nouride holds Nouride's own folder: name a folder inside it that does not."
        );
        assert_eq!(
            said("/data/people"),
            "/data/people holds peb's home: name a folder inside it."
        );
        assert_eq!(
            said("/home/tester/.ssh"),
            "/home/tester/.ssh holds keys (.ssh): no agent is given a credential folder."
        );
        assert_eq!(
            said("/home/tester/.config/gh"),
            "/home/tester/.config/gh holds keys (.config/gh): no agent is given a credential folder."
        );
        assert_eq!(said("/home/tester/.local/share/keyrings/x"), "/home/tester/.local/share/keyrings/x holds keys (.local/share/keyrings): no agent is given a credential folder.");
        // A name that only starts like one is not one.
        assert_eq!(refused(Path::new("/home/tester/projects/.sshfs"), &rules), None);
        assert_eq!(refused(Path::new("/home/tester/gh"), &rules), None);
        // What a home's hidden folders and its `bin` hold runs as the person: settings, hooks, what is on their PATH.
        for settings in [
            "/home/tester/.config",
            "/home/tester/.config/git",
            "/home/tester/.local/bin",
            "/home/tester/.cargo",
            "/home/tester/bin",
            "/data/people/peb/.profile.d",
        ] {
            let (home, name, hidden) = if settings.starts_with("/data") {
                ("/data/people/peb", "peb", ".profile.d")
            } else {
                (
                    "/home/tester",
                    "tester",
                    settings.trim_start_matches("/home/tester/").split('/').next().unwrap(),
                )
            };
            assert!(settings.starts_with(home));
            assert_eq!(
                said(settings),
                format!(
                    "{settings} holds what runs as {name} ({hidden}): no agent is given it. Name a project folder."
                )
            );
        }
        // A hidden folder inside a project is the project's, and so is its `bin`.
        assert_eq!(refused(Path::new("/home/tester/projects/.github"), &rules), None);
        assert_eq!(refused(Path::new("/home/tester/projects/bin"), &rules), None);
        assert_eq!(refused(Path::new("/home/tester/binaries"), &rules), None);
    }

    #[test]
    fn a_system_accounts_home_is_a_whole_home_too() {
        let homes = homes();
        let rules = rules_with(&homes, &[]);
        assert_eq!(
            refused(Path::new("/var/www"), &rules),
            Some("/var/www is www-data's whole home: name the folder inside it the agent needs.".into())
        );
        // Nouride's own user's home, where it is outside the install: never given either.
        let service = vec![("nouride".to_string(), 999, PathBuf::from("/home/nouride"))];
        assert!(refused(Path::new("/home/nouride"), &rules_with(&service, &[]))
            .unwrap()
            .contains("nouride's whole home"));
    }

    #[test]
    fn only_a_persons_folder_is_given() {
        let defs = login_defs("# a comment\nUID_MIN\t\t 1000\nUID_MAX 60000\nUMASK 077\n");
        assert_eq!(
            defs,
            Defs {
                uid_min: 1000,
                uid_max: 60000,
                umask: 0o077
            }
        );
        let path = Path::new("/srv/data");
        let of = |uid, name, gecos| owner_refused(path, &Owner { uid, name, gecos }, Some(999), defs);
        assert_eq!(of(1000, "tester", ""), None);
        assert_eq!(
            of(0, "root", ""),
            Some("/srv/data is root's: no agent is given a folder of root's. Name a folder a person owns.".into())
        );
        assert_eq!(
            of(33, "www-data", ""),
            Some("/srv/data is www-data's, an account of the system's: no agent is given it. Name a folder a person owns.".into())
        );
        assert_eq!(
            of(999, "nouride", ""),
            Some("/srv/data is Nouride's own user's: no agent is given it.".into())
        );
        assert_eq!(
            of(1500, "nr-nix", "nouride agent nix"),
            Some("/srv/data is agent nix's: no agent is given another agent's folder.".into())
        );
        assert!(of(65534, "nobody", "").unwrap().contains("an account of the system's"));
    }

    #[test]
    fn a_path_goes_into_a_units_settings_only_as_plain_text() {
        assert!(unit_safe(Path::new("/srv/data")));
        assert!(unit_safe(Path::new("/mnt/nas-1/photos_2026")));
        for bad in [
            "/srv/my data",
            "/srv/%h",
            "/srv/a\"b",
            "/srv/a\\b",
            "/srv/$x",
            "/srv/a;b",
        ] {
            assert!(!unit_safe(Path::new(bad)), "{bad}");
        }
    }
}
