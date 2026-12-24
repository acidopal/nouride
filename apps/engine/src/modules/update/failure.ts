/**
 * Which step of an update or a change of edition a message is the refusal of: the updater's refusals name their step.
 * A box reports it to the fleet and tries a release again by it (a `failed_verify` one is not, until the daemon
 * restarts), and the License page says it in words.
 *
 * A file the channel answered with an error status is a transfer that failed, whatever the file: the plugin says
 * `fetching checksums answered 404 (…)` for the checksum file and its signature alike. Read for the word `checksum`,
 * that was `failed_verify`: reported to the fleet as a bad release, and refused — a critical one too — until the
 * daemon restarted. A box that looked while a release was being published, its tarball up and its checksum file not
 * yet, would not take that release by itself until then.
 */
export function failureOutcome(message: string): "failed_download" | "failed_verify" | "failed_install" {
  if (/\banswered \d{3}\b/.test(message)) return "failed_download";
  if (/signed|signature|checksum/i.test(message)) return "failed_verify";
  if (/download/i.test(message)) return "failed_download";
  return "failed_install";
}
