#!/bin/sh
# Sign what a release has root install: `root.manifest.sig` beside each manifest, the hex of a raw Ed25519 signature
# over its exact bytes, which the root helper checks before it installs anything of the set (`manifest.rs`).
#
#   ROOT_SET_SIGNING_KEY="$(cat key.pem)" sh scripts/release/sign-root-set.sh dist/root-set/*/root.manifest
#
# OpenSSL 3 and nothing else, as `sign-checksums.sh`. The key reaches openssl on stdin and is never written to disk,
# put in argv or printed. Its public half must be one the helper carries (`KEYS` in its `manifest.rs`), and each
# signature is checked with it before it is kept: a wrong key fails here, at release time, and not on every install
# whose helper then refuses the release's set.
set -eu

keys_from="${ROOT_SET_KEYS_FROM:-$(dirname "$0")/../../packages/isolation/root/nouride-run/src/manifest.rs}"
[ -n "${ROOT_SET_SIGNING_KEY:-}" ] || { echo "ROOT_SET_SIGNING_KEY is not set" >&2; exit 1; }
case "$ROOT_SET_SIGNING_KEY" in
  *"PRIVATE KEY"*) ;;
  *) echo "ROOT_SET_SIGNING_KEY is not a PEM private key" >&2; exit 1 ;;
esac
[ "$#" -gt 0 ] || { echo "usage: sign-root-set.sh <root.manifest>..." >&2; exit 2; }
openssl pkeyutl -help 2>&1 | grep -q -- '-rawin' || { echo "OpenSSL 3 is needed to sign (pkeyutl -rawin)" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
hex() { od -An -tx1 -v "$1" | tr -d ' \n'; }

# The key's public half, as PEM to check with and as the 32 bytes the helper holds.
printf '%s\n' "$ROOT_SET_SIGNING_KEY" | openssl pkey -in /dev/stdin -pubout -out "$work/public.pem" 2>/dev/null \
  || { echo "ROOT_SET_SIGNING_KEY could not be read as a key" >&2; exit 1; }
openssl pkey -pubin -in "$work/public.pem" -outform DER 2>/dev/null | tail -c 32 > "$work/public.raw"
public="$(hex "$work/public.raw")"
# The helper's keys: every `0x..` byte between `KEYS` and the end of its list, as one line of hex.
carried="$(sed -n '/^pub const KEYS/,/^\]\];/p' "$keys_from" | grep -o '0x[0-9a-f][0-9a-f]' | sed 's/^0x//' | tr -d '\n')"
[ -n "$carried" ] || { echo "no keys in $keys_from" >&2; exit 1; }
found=0
rest="$carried"
while [ -n "$rest" ]; do
  key="$(printf '%s' "$rest" | cut -c1-64)"
  rest="$(printf '%s' "$rest" | cut -c65-)"
  [ "$key" = "$public" ] && found=1
done
[ "$found" = 1 ] || { echo "ROOT_SET_SIGNING_KEY is not a key the helper carries ($keys_from): no install would take what it signs" >&2; exit 1; }

for file in "$@"; do
  printf '%s\n' "$ROOT_SET_SIGNING_KEY" | openssl pkeyutl -sign -inkey /dev/stdin -rawin -in "$file" -out "$work/sig.bin"
  openssl pkeyutl -verify -pubin -inkey "$work/public.pem" -rawin -in "$file" -sigfile "$work/sig.bin" >/dev/null 2>&1 \
    || { echo "$file: the signature just made does not verify" >&2; exit 1; }
  { hex "$work/sig.bin"; echo; } > "$file.sig"
  echo "signed $file → $file.sig"
done
