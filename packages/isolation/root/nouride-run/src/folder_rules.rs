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
/// The ids of people's accounts as `useradd` gives them out: a home of one of these, or root's, is a person's.
const PEOPLE: std::ops::Range<u32> = 1000..60000;

/// What the refusals are read against: the user database's homes, Nouride's own folder, and the agent's own.
pub struct Rules<'a> {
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

/// A person's whole home, or root's: never given, and never looked above for a repository.
pub fn home_of<'a>(path: &Path, rules: &'a Rules) -> Option<&'a str> {
    rules
        .homes
        .iter()
        .find(|(_, uid, home)| home == path && home != Path::new("/") && (*uid == 0 || PEOPLE.contains(uid)))
        .map(|(name, _, _)| name.as_str())
}

/// Why `path` is not given to an agent, in a sentence; None where nothing here stands in the way.
pub fn refused(path: &Path, rules: &Rules) -> Option<String> {
    let shown = path.display();
    if path == Path::new("/") {
        return Some("/ is the whole machine: name the folder the agent needs.".into());
    }
    if let Some(name) = home_of(path, rules) {
        return Some(format!(
            "{shown} is {name}'s whole home: name the folder inside it the agent needs."
        ));
    }
    if SYSTEM.iter().any(|dir| inside(path, Path::new(dir))) {
        return Some(format!("{shown} is the system's own: no agent is given it."));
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
    let person = rules.homes.iter().find(|(_, uid, home)| {
        (*uid == 0 || PEOPLE.contains(uid)) && home != Path::new("/") && home != path && inside(home, path)
    });
    if let Some((name, _, _)) = person {
        return Some(format!("{shown} holds {name}'s home: name a folder inside it."));
    }
    if let Some(key) = key_in(path) {
        return Some(format!(
            "{shown} holds keys ({key}): no agent is given a credential folder."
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
            "/var/www",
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
        assert_eq!(refused(Path::new("/home/tester/.sshfs"), &rules), None);
        assert_eq!(refused(Path::new("/home/tester/gh"), &rules), None);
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
