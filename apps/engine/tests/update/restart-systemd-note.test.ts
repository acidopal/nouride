import { describe, expect, test } from "bun:test";
import { DaemonRestart } from "@/modules/update/restart.ts";

describe("a restart under a systemd unit that would not start it again", () => {
  test("is refused, and says to set Restart=always or use systemctl", () => {
    const restart = new DaemonRestart({ requestRestart: () => { throw new Error("must not end the process"); }, supervisor: () => ({ kind: "systemd", restartsOnExit: false }), busy: () => false });
    const answer = restart.request({ by: "cli" });
    expect(answer.ok).toBe(false);
    if (answer.ok) throw new Error("unreachable");
    expect(answer.why).toBe("no-restarter");
    expect(answer.note).toContain("Restart=always");
    expect(answer.note).toContain("systemctl restart");
  });
});
