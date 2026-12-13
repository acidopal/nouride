//! What the helper gave (`folders.rs`), kept as text in its own state, root's: each folder given, how, and which folder
//! it was (`folder_ident.rs`), each entry it put on a folder above one and what that entry was before, and each folder
//! of keys a walk left out, by what it is. Written before any file is touched, so a grant cut off part way is still one
//! `revoke` takes back.

use crate::folder_ident::Ident;
use crate::folder_rules::unit_safe;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

/// A path the record can hold on one line of its own: UTF-8, with no tab, line break or other control character.
fn one_line(path: &Path) -> bool {
    path.to_str().is_some() && !path.as_os_str().as_bytes().iter().any(|b| *b < 0x20 || *b == 0x7f)
}

pub const STATE: &str = "/var/lib/nouride-run";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    Read,
    Write,
}

impl Access {
    pub fn parse(text: &[u8]) -> Option<Access> {
        match text {
            b"r" => Some(Access::Read),
            b"rw" => Some(Access::Write),
            _ => None,
        }
    }

    pub fn word(self) -> &'static str {
        match self {
            Access::Read => "r",
            Access::Write => "rw",
        }
    }
}

/// A folder given: to whom, how, whether it is in the daemon's drop-in, and which of the shared entries the folder had
/// before it (Nouride's own user's, the owner's default), which a take leaves where they were.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Given {
    pub agent: String,
    pub access: Access,
    pub opened: bool,
    pub had_service: bool,
    /// Nouride's own user had an entry in the folder's default ACL, apart from one on the folder itself.
    pub had_service_default: bool,
    pub had_owner: bool,
    /// What the agent made there that its last take-back could not hand over: the grant is kept while any is left, so
    /// asking again walks again, and the agent's user stays while its files are in the person's folder.
    pub stuck: u64,
    /// The folder it was when given: a folder moved or renamed since is found by it, and one made in its place is not it.
    pub ident: Ident,
    pub path: PathBuf,
}

/// An entry this helper put on a folder above one given: whose (an agent's id, or `-` for Nouride's own user), and
/// what that user's entry there was before (None: none), to be put back as it was.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Passed {
    pub agent: String,
    pub had: Option<u16>,
    pub path: PathBuf,
}

/// A folder of keys a walk of a grant left out, by what it is: renamed, it is still one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Skipped {
    pub agent: String,
    pub ident: Ident,
    pub grant: PathBuf,
}

#[derive(Default, Debug, PartialEq, Eq)]
pub struct Record {
    pub given: Vec<Given>,
    /// Grants on a drive the person said is gone for good (`--drive-gone`), kept as they were: they hold no deletion up,
    /// and are listed again, to be taken back, once that drive is connected after all. A line `let-go\t` and a grant's.
    pub let_go: Vec<Given>,
    pub passed: Vec<Passed>,
    pub skipped: Vec<Skipped>,
}

fn damaged() -> String {
    format!("the helper's record of folders is damaged ({STATE}/folders)")
}

impl Record {
    /// A line each: `given\t<agent>\t<r|rw>\t<open|->\t<s|-><o|-><d|->\t<stuck>\t<ident>\t<path>`,
    /// `passed\t<who>\t<perm|->\t<path>` and `skip\t<agent>\t<ident>\t<grant>`. Anything else is an error, never a line dropped: a grant forgotten is one
    /// never taken back.
    pub fn parse(text: &str) -> Result<Record, String> {
        let mut record = Record::default();
        for line in text.split('\n').filter(|line| !line.is_empty()) {
            let fields: Vec<&str> = line.split('\t').collect();
            match fields.as_slice() {
                [kind @ ("given" | "let-go"), agent, access, opened, had, stuck, ident, path] => (if *kind == "given" {
                    &mut record.given
                } else {
                    &mut record.let_go
                })
                .push(Given {
                    agent: agent.to_string(),
                    access: Access::parse(access.as_bytes()).ok_or_else(damaged)?,
                    opened: *opened == "open",
                    had_service: had.starts_with('s'),
                    had_owner: had.as_bytes().get(1) == Some(&b'o'),
                    had_service_default: had.as_bytes().get(2) == Some(&b'd'),
                    stuck: stuck.parse().map_err(|_| damaged())?,
                    ident: Ident::parse(ident).ok_or_else(damaged)?,
                    path: PathBuf::from(path),
                }),
                ["passed", agent, had, path] => record.passed.push(Passed {
                    agent: agent.to_string(),
                    had: if *had == "-" {
                        None
                    } else {
                        Some(had.parse().map_err(|_| damaged())?)
                    },
                    path: PathBuf::from(path),
                }),
                ["skip", agent, ident, grant] => record.skipped.push(Skipped {
                    agent: agent.to_string(),
                    ident: Ident::parse(ident).ok_or_else(damaged)?,
                    grant: PathBuf::from(grant),
                }),
                _ => return Err(damaged()),
            }
        }
        Ok(record)
    }

    /// Paths are written as they are: `folders.rs` takes only plain text (`plain`), so none holds a tab or a newline.
    /// The record as its file holds it. Refused, with nothing to write, where a path holds a tab, a line break or any
    /// other control character: one line of the record is one grant, and a path that broke the line would forge another.
    pub fn render(&self) -> Result<String, String> {
        let paths = self
            .given
            .iter()
            .chain(self.let_go.iter())
            .map(|g| &g.path)
            .chain(self.passed.iter().map(|p| &p.path))
            .chain(self.skipped.iter().map(|s| &s.grant));
        if let Some(bad) = paths.into_iter().find(|path| !one_line(path)) {
            return Err(format!(
                "{} holds a control character, so it is not written into the helper's record.",
                bad.display()
            ));
        }
        let mut out = String::new();
        let kinds = self
            .given
            .iter()
            .map(|g| ("given", g))
            .chain(self.let_go.iter().map(|g| ("let-go", g)));
        for (kind, g) in kinds {
            let opened = if g.opened { "open" } else { "-" };
            let had = format!(
                "{}{}{}",
                if g.had_service { "s" } else { "-" },
                if g.had_owner { "o" } else { "-" },
                if g.had_service_default { "d" } else { "-" }
            );
            out.push_str(&format!(
                "{kind}\t{}\t{}\t{opened}\t{had}\t{}\t{}\t{}\n",
                g.agent,
                g.access.word(),
                g.stuck,
                g.ident.render(),
                g.path.display()
            ));
        }
        for p in &self.passed {
            let had = p.had.map_or("-".to_string(), |perm| perm.to_string());
            out.push_str(&format!("passed\t{}\t{had}\t{}\n", p.agent, p.path.display()));
        }
        for s in &self.skipped {
            out.push_str(&format!(
                "skip\t{}\t{}\t{}\n",
                s.agent,
                s.ident.render(),
                s.grant.display()
            ));
        }
        Ok(out)
    }

    /// The drop-in that opens each folder the record says, or None when there is none to open.
    /// Refused, with nothing written, where a folder it opens is not a path a unit holds as it is (`unit_safe`): a line
    /// break there would add a line of the agent's choosing to Nouride's own unit.
    pub fn drop_in(&self) -> Result<Option<String>, String> {
        let opened: Vec<&Given> = self.given.iter().filter(|given| given.opened).collect();
        if let Some(bad) = opened.iter().find(|given| !unit_safe(&given.path)) {
            return Err(format!(
                "{} cannot be written into Nouride's unit as it is, so the drop-in is not written.",
                bad.path.display()
            ));
        }
        if opened.is_empty() {
            return Ok(None);
        }
        let mut out = String::from(
            "# Written by nouride-run: folders outside the install that agents were given to write, opened for\n\
             # Nouride's service. Rewritten whole from the helper's record each time one is given or taken back\n\
             # (`nouride agent folder add|rm`); a change here is undone by the next.\n[Service]\n",
        );
        for given in opened {
            out.push_str(&format!("ReadWritePaths=-{}\n", given.path.display()));
        }
        Ok(Some(out))
    }

    /// Every folder of keys a walk left out, whichever agent's grant found it: renamed by one agent, a folder of keys
    /// is still one for the next, and after its grant is taken back.
    pub fn skips(&self) -> Vec<Ident> {
        let mut all: Vec<Ident> = Vec::new();
        for skipped in &self.skipped {
            if !all.contains(&skipped.ident) {
                all.push(skipped.ident);
            }
        }
        all
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: Ident = Ident {
        fsid: 0x0801_0000_cafe,
        ino: 1234567,
        born: Some((1_765_000_000, 42)),
        drive: None,
        granted: None,
    };

    #[test]
    fn the_record_reads_back_as_written_and_a_damaged_one_is_an_error() {
        let record = Record {
            let_go: vec![],
            given: vec![
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: false,
                    had_service: false,
                    had_owner: true,
                    had_service_default: true,
                    stuck: 0,
                    ident: ID,
                    path: "/home/tester/projects".into(),
                },
                Given {
                    agent: "nix".into(),
                    access: Access::Read,
                    opened: false,
                    had_service: true,
                    had_owner: false,
                    had_service_default: false,
                    stuck: 3,
                    ident: Ident { born: None, ..ID },
                    path: "/home/tester/photos 2026".into(),
                },
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: true,
                    had_service: false,
                    had_owner: false,
                    had_service_default: false,
                    stuck: 0,
                    ident: ID,
                    path: "/srv/data".into(),
                },
            ],
            passed: vec![
                Passed {
                    agent: "nouva".into(),
                    had: None,
                    path: "/home/tester".into(),
                },
                Passed {
                    agent: "-".into(),
                    had: Some(4),
                    path: "/home/tester".into(),
                },
            ],
            skipped: vec![Skipped {
                agent: "nouva".into(),
                ident: ID,
                grant: "/home/tester/projects".into(),
            }],
        };
        assert_eq!(Record::parse(&record.render().unwrap()).unwrap(), record);
        // A grant let go on a drive said gone: a line of its own kind, read back as it was.
        let let_go = Record {
            let_go: record.given.clone(),
            ..Record::default()
        };
        let text = let_go.render().unwrap();
        assert!(text.starts_with("let-go\t"), "{text}");
        assert_eq!(Record::parse(&text).unwrap(), let_go);
        assert!(Record::parse("given\tnouva\twx\t-\t--\t0\tf:1:-\t/x\n").is_err());
        assert!(Record::parse("given\tnouva\trw\t-\t---\tmany\tf:1:-\t/x\n").is_err());
        assert!(Record::parse("given\tnouva\trw\t-\t---\t0\t/x\n").is_err());
        assert!(Record::parse("passed\tnouva\tx\t/x\n").is_err());
        assert!(Record::parse("skip\tnouva\t12\t/x\n").is_err());
        assert!(Record::parse("skip\tnouva\t2049:1234567\t/x\n").is_err());
        assert!(Record::parse("something else\n").is_err());
        assert_eq!(Record::parse("").unwrap(), Record::default());
        assert_eq!(record.skips(), vec![ID]);
    }

    #[test]
    fn the_drop_in_opens_what_was_opened_and_goes_with_the_last() {
        let mut record = Record {
            let_go: vec![],
            given: vec![
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: true,
                    had_service: false,
                    had_owner: false,
                    had_service_default: false,
                    stuck: 0,
                    ident: ID,
                    path: "/srv/data".into(),
                },
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: false,
                    had_service: false,
                    had_owner: false,
                    had_service_default: false,
                    stuck: 0,
                    ident: ID,
                    path: "/home/tester/projects".into(),
                },
            ],
            passed: vec![],
            skipped: vec![],
        };
        let text = record.drop_in().unwrap().unwrap();
        assert!(text.contains("[Service]\nReadWritePaths=-/srv/data\n"));
        assert!(!text.contains("/home/tester"));
        record.given.remove(0);
        assert_eq!(record.drop_in(), Ok(None));
    }

    #[test]
    fn a_path_that_breaks_a_line_is_never_written_into_the_record_or_the_unit() {
        let given = |path: &str, opened: bool| Given {
            agent: "nouva".into(),
            access: Access::Write,
            opened,
            had_service: false,
            had_owner: false,
            had_service_default: false,
            stuck: 1,
            ident: ID,
            path: path.into(),
        };
        for bad in [
            "/srv/x\nExecStartPre=+/srv/run",
            "/home/p/x\tpassed\tnouva\t7\t",
            "/srv/x\r",
        ] {
            let record = Record {
                let_go: vec![],
                given: vec![given(bad, false)],
                passed: vec![],
                skipped: vec![],
            };
            assert!(record.render().is_err(), "{bad:?}");
        }
        // A path the unit cannot hold as it is: a space, a quote, a specifier.
        for bad in ["/srv/my data", "/srv/%h", "/srv/x\nExecStartPre=+/srv/run"] {
            let record = Record {
                let_go: vec![],
                given: vec![given(bad, true)],
                passed: vec![],
                skipped: vec![],
            };
            assert!(record.drop_in().is_err(), "{bad:?}");
        }
        let fine = Record {
            let_go: vec![],
            given: vec![given("/srv/data", true)],
            passed: vec![],
            skipped: vec![],
        };
        assert!(fine.render().is_ok() && fine.drop_in().is_ok());
    }
}
