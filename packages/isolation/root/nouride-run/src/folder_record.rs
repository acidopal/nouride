//! What the helper gave (`folders.rs`), kept as text in its own state, root's: each folder given and how, each entry it
//! put on a folder above one and what that entry was before, and each folder of keys a walk left out, by inode. Written
//! before any file is touched, so a grant cut off part way is still one `revoke` takes back.

use std::path::PathBuf;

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

/// A folder of keys a walk of a grant left out, by (dev, ino).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Skipped {
    pub agent: String,
    pub inode: (u64, u64),
    pub grant: PathBuf,
}

#[derive(Default, Debug, PartialEq, Eq)]
pub struct Record {
    pub given: Vec<Given>,
    pub passed: Vec<Passed>,
    pub skipped: Vec<Skipped>,
}

fn damaged() -> String {
    format!("the helper's record of folders is damaged ({STATE}/folders)")
}

impl Record {
    /// A line each: `given\t<agent>\t<r|rw>\t<open|->\t<s|-><o|-><d|->\t<stuck>\t<path>`, `passed\t<who>\t<perm|->\t<path>` and
    /// `skip\t<agent>\t<dev>:<ino>\t<grant>`. Anything else is an error, never a line dropped: a grant forgotten is one
    /// never taken back.
    pub fn parse(text: &str) -> Result<Record, String> {
        let mut record = Record::default();
        for line in text.split('\n').filter(|line| !line.is_empty()) {
            let fields: Vec<&str> = line.split('\t').collect();
            match fields.as_slice() {
                ["given", agent, access, opened, had, stuck, path] => record.given.push(Given {
                    agent: agent.to_string(),
                    access: Access::parse(access.as_bytes()).ok_or_else(damaged)?,
                    opened: *opened == "open",
                    had_service: had.starts_with('s'),
                    had_owner: had.as_bytes().get(1) == Some(&b'o'),
                    had_service_default: had.as_bytes().get(2) == Some(&b'd'),
                    stuck: stuck.parse().map_err(|_| damaged())?,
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
                ["skip", agent, inode, grant] => {
                    let (dev, ino) = inode.split_once(':').ok_or_else(damaged)?;
                    record.skipped.push(Skipped {
                        agent: agent.to_string(),
                        inode: (dev.parse().map_err(|_| damaged())?, ino.parse().map_err(|_| damaged())?),
                        grant: PathBuf::from(grant),
                    })
                }
                _ => return Err(damaged()),
            }
        }
        Ok(record)
    }

    /// Paths are written as they are: `folders.rs` takes only plain text (`plain`), so none holds a tab or a newline.
    pub fn render(&self) -> String {
        let mut out = String::new();
        for g in &self.given {
            let opened = if g.opened { "open" } else { "-" };
            let had = format!(
                "{}{}{}",
                if g.had_service { "s" } else { "-" },
                if g.had_owner { "o" } else { "-" },
                if g.had_service_default { "d" } else { "-" }
            );
            out.push_str(&format!(
                "given\t{}\t{}\t{opened}\t{had}\t{}\t{}\n",
                g.agent,
                g.access.word(),
                g.stuck,
                g.path.display()
            ));
        }
        for p in &self.passed {
            let had = p.had.map_or("-".to_string(), |perm| perm.to_string());
            out.push_str(&format!("passed\t{}\t{had}\t{}\n", p.agent, p.path.display()));
        }
        for s in &self.skipped {
            out.push_str(&format!(
                "skip\t{}\t{}:{}\t{}\n",
                s.agent,
                s.inode.0,
                s.inode.1,
                s.grant.display()
            ));
        }
        out
    }

    /// The drop-in that opens each folder the record says, or None when there is none to open.
    pub fn drop_in(&self) -> Option<String> {
        let opened: Vec<&Given> = self.given.iter().filter(|given| given.opened).collect();
        if opened.is_empty() {
            return None;
        }
        let mut out = String::from(
            "# Written by nouride-run: folders outside the install that agents were given to write, opened for\n\
             # Nouride's service. Rewritten whole from the helper's record each time one is given or taken back\n\
             # (`nouride agent folder add|rm`); a change here is undone by the next.\n[Service]\n",
        );
        for given in opened {
            out.push_str(&format!("ReadWritePaths=-{}\n", given.path.display()));
        }
        Some(out)
    }

    /// Every folder of keys a walk left out, whichever agent's grant found it: renamed by one agent, a folder of keys
    /// is still one for the next, and after its grant is taken back.
    pub fn skips(&self) -> Vec<(u64, u64)> {
        let mut all: Vec<(u64, u64)> = self.skipped.iter().map(|s| s.inode).collect();
        all.sort_unstable();
        all.dedup();
        all
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_record_reads_back_as_written_and_a_damaged_one_is_an_error() {
        let record = Record {
            given: vec![
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: false,
                    had_service: false,
                    had_owner: true,
                    had_service_default: true,
                    stuck: 0,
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
                inode: (2049, 1234567),
                grant: "/home/tester/projects".into(),
            }],
        };
        assert_eq!(Record::parse(&record.render()).unwrap(), record);
        assert!(Record::parse("given\tnouva\twx\t-\t--\t0\t/x\n").is_err());
        assert!(Record::parse("given\tnouva\trw\t-\t---\tmany\t/x\n").is_err());
        assert!(Record::parse("passed\tnouva\tx\t/x\n").is_err());
        assert!(Record::parse("skip\tnouva\t12\t/x\n").is_err());
        assert!(Record::parse("something else\n").is_err());
        assert_eq!(Record::parse("").unwrap(), Record::default());
        assert_eq!(record.skips(), vec![(2049, 1234567)]);
    }

    #[test]
    fn the_drop_in_opens_what_was_opened_and_goes_with_the_last() {
        let mut record = Record {
            given: vec![
                Given {
                    agent: "nouva".into(),
                    access: Access::Write,
                    opened: true,
                    had_service: false,
                    had_owner: false,
                    had_service_default: false,
                    stuck: 0,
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
                    path: "/home/tester/projects".into(),
                },
            ],
            passed: vec![],
            skipped: vec![],
        };
        let text = record.drop_in().unwrap();
        assert!(text.contains("[Service]\nReadWritePaths=-/srv/data\n"));
        assert!(!text.contains("/home/tester"));
        record.given.remove(0);
        assert_eq!(record.drop_in(), None);
    }
}
