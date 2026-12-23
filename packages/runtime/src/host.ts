/**
 * The platform and architecture this process is running on, asked of the operating system when it is called.
 *
 * Not `process.platform` / `process.arch`: `bun build --compile --target=…` folds those two into string literals of the
 * target it compiled for, so code lifted out of one compiled binary and compiled again for another target keeps
 * believing it is the first. A darwin-arm64 binary made that way from the linux-x64 release's code said `linux/x64` in
 * `nouride update --check` and would have installed the Linux build over itself (finding 3 of issue #7 on
 * nouride-releases). `os.platform()` and `os.arch()` are calls, which no compile folds — the answer is the machine's.
 */

import { arch, hostname, platform } from "node:os";
import { listDir } from "./fs.ts";

export interface RunningPlatform {
  /** `linux`, `darwin`, … — what `uname` would say, in Node's spelling. */
  platform: string;
  /** `x64`, `arm64`, … */
  arch: string;
}

export function runningPlatform(): RunningPlatform {
  return { platform: platform(), arch: arch() };
}

/** The C library programs here are built for; Linux only, null elsewhere. musl's loader is the one file every musl system has and no glibc system does. */
export function runningLibc(): "glibc" | "musl" | null {
  if (platform() !== "linux") return null;
  return listDir("/lib").some((entry) => entry.name.startsWith("ld-musl-")) ? "musl" : "glibc";
}

/** What this machine is called on its network (`vps-01`, `Living-Room.local`), as a person would know it by. */
export function machineName(): string {
  return hostname();
}
