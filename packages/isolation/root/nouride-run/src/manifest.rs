//! What a release says root should have, and that the release said it: the manifest `nouride update` leaves in the
//! install's `run/`, and the Ed25519 signature beside it.
//!
//! The install directory is the service account's, and everything an agent runs is that account. So nothing read from
//! it is believed until the manifest's signature is checked against a key compiled in here, and each file against the
//! SHA-256 the manifest gives it. Where the files came from is no part of it.
//!
//!   nouride-root 1
//!   release 0.8.65
//!   level 2
//!   file <sha256, hex> <its path under run/>
//!
//! A release is compared by its three numbers: one older than what is installed is never installed over it, so a
//! signed set from before a fix cannot be played back to undo it.

use crate::sha256::{self, Sha256};

/// The keys a release's root set is signed with, each its 32 bytes. A list, so a key can be replaced: a release signed
/// with the next key is taken by helpers that carry both, and the old one goes once every install has passed the
/// release that added the new one. The private half is in the release workflow's secrets and nowhere in this tree.
pub const KEYS: &[[u8; 32]] = &[[
    0x23, 0x12, 0xa3, 0x3b, 0xa8, 0x48, 0xb3, 0xd8, 0x7d, 0xfa, 0xf3, 0x45, 0xf9, 0xaa, 0x89, 0xf2, 0x08, 0x51, 0xe9,
    0x43, 0x73, 0x00, 0xd4, 0xa8, 0xbd, 0xdc, 0xb9, 0xeb, 0x6a, 0xe2, 0x60, 0xa1,
]];

/// The first line of a manifest this helper reads.
const HEAD: &str = "nouride-root 1";

/// A release's three numbers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Release(pub u32, pub u32, pub u32);

impl Release {
    /// `0.8.65`, with or without a `v`, and whatever follows a `-` left out: a pre-release is its release here.
    pub fn parse(text: &str) -> Option<Release> {
        let core = text.strip_prefix('v').unwrap_or(text).split('-').next()?;
        let mut parts = core.split('.').map(|part| {
            (!part.is_empty() && part.len() <= 9 && part.bytes().all(|b| b.is_ascii_digit()))
                .then(|| part.parse::<u32>().ok())
                .flatten()
        });
        let release = Release(parts.next()??, parts.next()??, parts.next()??);
        parts.next().is_none().then_some(release)
    }
}

impl std::fmt::Display for Release {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.0, self.1, self.2)
    }
}

#[derive(Debug)]
pub struct Manifest {
    pub release: Release,
    /// The protocol level of the helper it carries.
    pub level: u32,
    /// Each file's path under `run/`, and the SHA-256 it must have.
    pub files: Vec<(String, [u8; 32])>,
}

/// A path a manifest may name: under `run/`, never out of it.
fn is_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 200
        && !path.starts_with('/')
        && path
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && path.bytes().all(|b| b.is_ascii_alphanumeric() || b"._@/-".contains(&b))
}

/// The manifest read. An error is a reason, said to the daemon.
pub fn parse(text: &str) -> Result<Manifest, String> {
    let mut lines = text.lines();
    if lines.next() != Some(HEAD) {
        return Err(format!("the release's list of what root installs is not one this helper reads (it starts with something other than \"{HEAD}\")"));
    }
    let (mut release, mut level, mut files) = (None, None, Vec::new());
    for line in lines {
        match line.split_once(' ') {
            Some(("release", value)) => release = Release::parse(value),
            Some(("level", value)) => level = value.parse::<u32>().ok(),
            Some(("file", rest)) => {
                let entry = rest
                    .split_once(' ')
                    .and_then(|(hash, path)| Some((path, sha256::from_hex(hash)?)))
                    .filter(|(path, _)| is_path(path));
                let Some((path, hash)) = entry else {
                    return Err(format!(
                        "the release's list of what root installs has a line it cannot read: {line:?}"
                    ));
                };
                files.push((path.to_string(), hash));
            }
            // A line a later release adds is passed over: the signature covers it, and this helper does not need it.
            _ => {}
        }
    }
    match (release, level) {
        (Some(release), Some(level)) => Ok(Manifest { release, level, files }),
        _ => Err("the release's list of what root installs names no release or no level".into()),
    }
}

/// 64 bytes from their hex, as the signature file holds them (a line break after is passed over).
fn signature_bytes(hex: &[u8]) -> Option<[u8; 64]> {
    let text = std::str::from_utf8(hex).ok()?.trim();
    if text.len() != 128 {
        return None;
    }
    let (first, second) = (sha256::from_hex(&text[..64])?, sha256::from_hex(&text[64..])?);
    let mut out = [0u8; 64];
    out[..32].copy_from_slice(&first);
    out[32..].copy_from_slice(&second);
    Some(out)
}

/// Whether `signature` (hex, as the release wrote it) is one of `keys`' over exactly these bytes.
pub fn signed(manifest: &[u8], signature: &[u8], keys: &[[u8; 32]]) -> bool {
    let Some(raw) = signature_bytes(signature) else {
        return false;
    };
    let Ok(signature) = ed25519_compact::Signature::from_slice(&raw) else {
        return false;
    };
    keys.iter().any(|key| {
        ed25519_compact::PublicKey::from_slice(key).is_ok_and(|key| key.verify(manifest, &signature).is_ok())
    })
}

/// A file's SHA-256.
pub fn digest(bytes: &[u8]) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(bytes);
    hash.finish()
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A key pair of a test's own, from a seed: never one a release is signed with.
    pub fn test_key(seed: u8) -> ed25519_compact::KeyPair {
        ed25519_compact::KeyPair::from_seed(ed25519_compact::Seed::new([seed; 32]))
    }

    pub fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    /// `manifest` signed with `key`, as the release's script writes it.
    pub fn sign(key: &ed25519_compact::KeyPair, manifest: &[u8]) -> Vec<u8> {
        format!("{}\n", hex(key.sk.sign(manifest, None).as_ref())).into_bytes()
    }

    pub fn public(key: &ed25519_compact::KeyPair) -> [u8; 32] {
        let mut out = [0u8; 32];
        out.copy_from_slice(key.pk.as_ref());
        out
    }

    fn unhex(text: &str) -> Vec<u8> {
        (0..text.len() / 2)
            .map(|i| u8::from_str_radix(&text[2 * i..2 * i + 2], 16).unwrap())
            .collect()
    }

    /// RFC 8032, section 7.1: what any Ed25519 must accept, and with one bit changed refuse.
    #[test]
    fn the_signature_check_is_ed25519_as_rfc_8032_gives_it() {
        let vectors = [
            (
                "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
                "",
                "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
            ),
            (
                "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
                "72",
                "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
            ),
            (
                "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
                "af82",
                "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
            ),
        ];
        for (key, message, signature) in vectors {
            let mut public = [0u8; 32];
            public.copy_from_slice(&unhex(key));
            let message = unhex(message);
            assert!(signed(&message, signature.as_bytes(), &[public]), "{key}");
            // One bit of the message, of the signature, of the key: each is another signature's.
            let mut other = message.clone();
            other.push(0);
            assert!(!signed(&other, signature.as_bytes(), &[public]));
            let flipped = format!("{}{}", if &signature[..1] == "0" { "1" } else { "0" }, &signature[1..]);
            assert!(!signed(&message, flipped.as_bytes(), &[public]));
            let mut wrong = public;
            wrong[0] ^= 1;
            assert!(!signed(&message, signature.as_bytes(), &[wrong]));
        }
    }

    #[test]
    fn a_manifest_is_signed_only_by_a_key_in_the_list_over_exactly_its_bytes() {
        let (ours, theirs) = (test_key(1), test_key(2));
        let manifest = b"nouride-root 1\nrelease 0.8.65\nlevel 2\n";
        let signature = sign(&ours, manifest);
        assert!(signed(manifest, &signature, &[public(&ours)]));
        // A list of two: the old key and the next, while a key is being replaced.
        assert!(signed(manifest, &signature, &[public(&theirs), public(&ours)]));
        assert!(!signed(manifest, &signature, &[public(&theirs)]));
        assert!(!signed(manifest, &signature, &[]));
        assert!(!signed(
            b"nouride-root 1\nrelease 0.8.66\nlevel 2\n",
            &signature,
            &[public(&ours)]
        ));
        // Anything that is not a signature is not one: empty, short, not hex.
        for not in [&b""[..], b"00", &[b'z'; 128][..], &signature[..100]] {
            assert!(!signed(manifest, not, &[public(&ours)]));
        }
    }

    #[test]
    fn the_keys_compiled_in_are_keys_and_no_test_key_is_among_them() {
        assert!(!KEYS.is_empty());
        for key in KEYS {
            assert!(ed25519_compact::PublicKey::from_slice(key).is_ok());
            for seed in 1..=9 {
                assert_ne!(*key, public(&test_key(seed)));
            }
        }
    }

    #[test]
    fn a_manifest_names_its_release_its_level_and_each_file_under_run() {
        let hash = "a".repeat(64);
        let text = format!("nouride-root 1\nrelease 0.8.65\nlevel 2\nfile {hash} nouride-run\nfile {hash} root/pkg/backends/apt.sh\nlater 1\n");
        let read = parse(&text).unwrap();
        assert_eq!((read.release, read.level), (Release(0, 8, 65), 2));
        assert_eq!(read.files.len(), 2);
        assert_eq!(read.files[1].0, "root/pkg/backends/apt.sh");
        // Another list's first line, no release, and a file that would leave `run/` or names no hash.
        assert!(parse("nouride-root 2\nrelease 0.8.65\nlevel 2\n")
            .unwrap_err()
            .contains("not one this helper reads"));
        assert!(parse("nouride-root 1\nlevel 2\n")
            .unwrap_err()
            .contains("no release or no level"));
        for bad in ["../nouride-run", "/etc/passwd", "root//x", "root/./x", "root/a b", ""] {
            let text = format!("nouride-root 1\nrelease 0.8.65\nlevel 2\nfile {hash} {bad}\n");
            assert!(parse(&text).unwrap_err().contains("a line it cannot read"), "{bad}");
        }
        assert!(parse("nouride-root 1\nrelease 0.8.65\nlevel 2\nfile abc nouride-run\n").is_err());
    }

    #[test]
    fn a_release_is_compared_by_its_three_numbers() {
        assert_eq!(Release::parse("v0.8.65"), Some(Release(0, 8, 65)));
        assert_eq!(Release::parse("0.8.65-rc.1"), Some(Release(0, 8, 65)));
        assert!(Release::parse("0.8.9").unwrap() < Release::parse("0.8.10").unwrap());
        assert!(Release::parse("0.9.0").unwrap() > Release::parse("0.8.99").unwrap());
        assert!(Release::parse("1.0.0").unwrap() > Release::parse("0.10.3").unwrap());
        for not in ["", "0.8", "0.8.65.1", "0.8.x", "latest", "0..1", "0.8.-1"] {
            assert_eq!(Release::parse(not), None, "{not}");
        }
    }
}
