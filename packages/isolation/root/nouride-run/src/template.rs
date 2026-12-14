//! A template of what root installs, written with this machine's values: the helper's reading of what
//! `packages/isolation/src/template.ts` writes at the first install, held to it by fixtures both sides read
//! (`tests/fixtures/render`).
//!
//! A unit's text depends on the machine, so a release signs the template and not the unit, and the values are root's
//! own file, written by `install.sh`. Nothing a request says reaches a unit: a daemon that could name a value here could
//! name the user a root service runs as.
//!
//! A template is its text, line by line, and a line may carry three things and nothing else:
//!
//!   `?name ` / `!name `     at its start: kept only where the value is there and not empty (`!`: is not)
//!   `?name>=7 `             … only where the value is a whole number of at least that (`!`: is not)
//!   `*name `                after those: the line once for each of a value's several, none where it has none
//!   `@NAME@`                anywhere: the value, or within a `*name` line each of them in turn
//!
//! A value a kept line names and the machine never recorded is a refusal that names it, never an empty string.

use std::collections::BTreeMap;

/// A machine's values: each name's, one for most, several for a list.
pub type Facts = BTreeMap<String, Vec<String>>;

/// The values file read: `name=value` a line, a name written again a list; anything else is passed over.
pub fn parse_facts(text: &str) -> Facts {
    let mut facts = Facts::new();
    for line in text.split('\n') {
        let Some((name, value)) = line.split_once('=') else {
            continue;
        };
        if is_name(name) {
            facts.entry(name.to_string()).or_default().push(value.to_string());
        }
    }
    facts
}

fn is_name(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
}

/// A number a guard or a value may be: digits, at most nine, so both readers hold the same number exactly.
fn number(text: &str) -> Option<u64> {
    if text.is_empty() || text.len() > 9 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// A guard at the start of `line`: whether it asks for the value (`?`) or its absence, the name, the least number, and
/// how much of the line it is. None where the line does not start with one.
fn guard(line: &str) -> Option<(bool, &str, Option<u64>, usize)> {
    let wants = match line.as_bytes().first()? {
        b'?' => true,
        b'!' => false,
        _ => return None,
    };
    let rest = &line[1..];
    let name_len = rest
        .bytes()
        .take_while(|b| b.is_ascii_lowercase() || *b == b'_')
        .count();
    if name_len == 0 {
        return None;
    }
    let name = &rest[..name_len];
    let mut at = 1 + name_len;
    let mut least = None;
    if line[at..].starts_with(">=") {
        let digits = line[at + 2..].bytes().take_while(u8::is_ascii_digit).count();
        least = Some(number(&line[at + 2..at + 2 + digits])?);
        at += 2 + digits;
    }
    match line.as_bytes().get(at) {
        None => Some((wants, name, least, at)),
        Some(b' ') => Some((wants, name, least, at + 1)),
        Some(_) => None,
    }
}

fn holds(facts: &Facts, name: &str, least: Option<u64>) -> bool {
    let value = facts
        .get(name)
        .and_then(|values| values.first())
        .map_or("", String::as_str);
    match least {
        None => !value.is_empty(),
        Some(least) => number(value).is_some_and(|value| value >= least),
    }
}

/// `*name ` at the start of `line`: the list's name and how much of the line it is.
fn repeat(line: &str) -> Option<(&str, usize)> {
    let rest = line.strip_prefix('*')?;
    let name_len = rest
        .bytes()
        .take_while(|b| b.is_ascii_lowercase() || *b == b'_')
        .count();
    (name_len > 0 && rest.as_bytes().get(name_len) == Some(&b' ')).then(|| (&rest[..name_len], name_len + 2))
}

/// A line's places filled; `each` is the value of the list the line repeats for, under its own name.
fn fill(line: &str, facts: &Facts, each: Option<(&str, &str)>) -> Result<String, String> {
    let bytes = line.as_bytes();
    let mut out = String::with_capacity(line.len());
    let mut copied = 0;
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] != b'@' {
            at += 1;
            continue;
        }
        let len = bytes[at + 1..]
            .iter()
            .take_while(|b| b.is_ascii_uppercase() || **b == b'_')
            .count();
        if len == 0 || bytes.get(at + 1 + len) != Some(&b'@') {
            at += 1;
            continue;
        }
        let place = &line[at + 1..at + 1 + len];
        let name = place.to_ascii_lowercase();
        let value = match each {
            Some((list, value)) if list == name => value,
            _ => facts
                .get(&name)
                .and_then(|values| values.first())
                .map(String::as_str)
                .ok_or_else(|| format!("the template names {place}, a value this install has not recorded"))?,
        };
        out.push_str(&line[copied..at]);
        out.push_str(value);
        at += len + 2;
        copied = at;
    }
    out.push_str(&line[copied..]);
    Ok(out)
}

/// The template written with these values, or the value a line it keeps names and they do not have.
pub fn render(template: &str, facts: &Facts) -> Result<String, String> {
    let mut out: Vec<String> = Vec::new();
    for whole in template.split('\n') {
        let mut line = whole;
        let mut kept = true;
        while let Some((wants, name, least, len)) = guard(line) {
            if holds(facts, name, least) != wants {
                kept = false;
            }
            line = &line[len..];
        }
        if !kept {
            continue;
        }
        let Some((list, len)) = repeat(line) else {
            out.push(fill(line, facts, None)?);
            continue;
        };
        for value in facts.get(list).map_or(&[][..], Vec::as_slice) {
            out.push(fill(&line[len..], facts, Some((list, value)))?);
        }
    }
    Ok(out.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(pairs: &[(&str, &str)]) -> Facts {
        let mut facts = Facts::new();
        for (name, value) in pairs {
            facts.entry(name.to_string()).or_default().push(value.to_string());
        }
        facts
    }

    #[test]
    fn a_place_takes_its_value_and_the_rest_of_the_text_is_left_as_it_is() {
        let f = facts(&[("user", "nouride"), ("dir", "/srv/nouride")]);
        assert_eq!(
            render(
                "User=@USER@\n# for @USER@ in @DIR@, see nouride-run@.service and \"$@\"\n",
                &f
            )
            .unwrap(),
            "User=nouride\n# for nouride in /srv/nouride, see nouride-run@.service and \"$@\"\n"
        );
        // What only looks like a place is text: lower case, nothing between, no second `@`.
        assert_eq!(
            render("a@b@ @@ @USER @user@ é@USER@é", &f).unwrap(),
            "a@b@ @@ @USER @user@ énourideé"
        );
    }

    #[test]
    fn a_guard_keeps_its_line_only_where_it_holds_and_guards_stack() {
        let f = facts(&[("user", "nouride"), ("systemd", "252"), ("key_file", "")]);
        let template = [
            "?user has a user",
            "!user has none",
            "?key_file has a key file",
            "!key_file has no key file",
            "?systemd>=243 oom",
            "?systemd>=252 exactly",
            "?systemd>=257 private",
            "!systemd>=257 no cgroups line",
            "!privileged ?user both",
            "!privileged ?key_file one fails",
            "!privileged",
            "?privileged",
            "end",
        ]
        .join("\n");
        assert_eq!(
            render(&template, &f).unwrap().split('\n').collect::<Vec<_>>(),
            [
                "has a user",
                "has no key file",
                "oom",
                "exactly",
                "no cgroups line",
                "both",
                "",
                "end"
            ]
        );
        // A number guard fails where the value is none, or is not a whole number.
        assert_eq!(render("?systemd>=243 oom\nend", &Facts::new()).unwrap(), "end");
        assert_eq!(
            render("?systemd>=243 oom\nend", &facts(&[("systemd", "v252")])).unwrap(),
            "end"
        );
        // What is not a guard is the line's own text: no name, a number that is none, no space after.
        assert_eq!(
            render("? x\n?a>= x\n?a>=1x\n!A b", &f).unwrap(),
            "? x\n?a>= x\n?a>=1x\n!A b"
        );
    }

    #[test]
    fn a_repeated_line_is_written_for_each_value_and_not_at_all_for_none() {
        let f = facts(&[("user", "nouride"), ("env", "PORT=18254"), ("env", "A=b c")]);
        assert_eq!(
            render("*env Environment=@ENV@ # as @USER@\n*reads --reads @READS@\nend", &f).unwrap(),
            "Environment=PORT=18254 # as nouride\nEnvironment=A=b c # as nouride\nend"
        );
        assert_eq!(
            render("?user *env E=@ENV@\n!user *env never=@ENV@", &f).unwrap(),
            "E=PORT=18254\nE=A=b c"
        );
    }

    #[test]
    fn a_value_a_kept_line_names_and_the_machine_never_recorded_is_a_refusal_not_a_hole() {
        let f = facts(&[("user", "nouride")]);
        assert_eq!(
            render("ExecStart=@EXEC_START@", &f).unwrap_err(),
            "the template names EXEC_START, a value this install has not recorded"
        );
        assert_eq!(render("?privileged ExecStart=@EXEC_START@\nend", &f).unwrap(), "end");
    }

    /// What the daemon writes for a handful of machines, kept in `tests/fixtures/render` by its own tests
    /// (`tests/contracts/root-templates.test.ts`): each machine's values file, and each template written with it.
    #[test]
    fn every_template_is_written_as_the_daemon_writes_it_for_every_machine_kept() {
        let fixtures = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/render");
        let read = |path: std::path::PathBuf| {
            std::fs::read_to_string(&path).unwrap_or_else(|err| panic!("{}: {err}", path.display()))
        };
        let mut written = 0;
        for machine in std::fs::read_dir(&fixtures).unwrap().flatten() {
            let name = machine.file_name().into_string().unwrap();
            if name == "templates" {
                continue;
            }
            let values = parse_facts(&read(machine.path().join("facts")));
            for template in std::fs::read_dir(fixtures.join("templates")).unwrap().flatten() {
                let of = template.file_name().into_string().unwrap();
                let wanted = read(machine.path().join(format!("{of}.out")));
                assert_eq!(render(&read(template.path()), &values).unwrap(), wanted, "{name}/{of}");
                written += 1;
            }
        }
        // Every machine and every template: fixtures gone missing would pass a loop over nothing.
        assert_eq!(written, 25);
    }

    #[test]
    fn the_values_file_reads_a_name_written_again_as_a_list_and_passes_over_the_rest() {
        let read = parse_facts(
            "# a note\nuser=nouride\nenv=PORT=18254\nenv=A=b c\nUser=root\n=x\nempty=\n\nserve_args= --a\n",
        );
        assert_eq!(read.get("user").unwrap(), &["nouride"]);
        assert_eq!(read.get("env").unwrap(), &["PORT=18254", "A=b c"]);
        assert_eq!(read.get("empty").unwrap(), &[""]);
        assert_eq!(read.get("serve_args").unwrap(), &[" --a"]);
        assert_eq!(read.len(), 4);
    }
}
