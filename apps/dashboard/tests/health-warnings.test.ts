/**
 * The Overview's warnings: the daemon's own issues, and each pack that did not load.
 *
 * A daemon whose one pack had failed showed "System Healthy" and nothing else: `/health` stays `ok` over a failed pack,
 * on purpose, so the page is where it has to be said.
 */

import { describe, expect, test } from "bun:test";
import { healthWarnings, warningParts } from "@/commons/lib/health-warnings";

describe("the Overview's warnings", () => {
  test("say each pack that did not load, with how to bring it back, after the daemon's own issues", () => {
    expect(healthWarnings({ issues: ["telegram:nouva: reconnecting"], failedAgents: ["e2e"] })).toEqual([
      "telegram:nouva: reconnecting",
      "Agent e2e did not start: something in its files is wrong. Whoever runs this server needs to fix them, then reload it.",
    ]);
  });

  test("a connection stopped for good is said as a person reads it, with where to see it", () => {
    expect(healthWarnings({ issues: ["whatsapp:shop: dead", "telegram:nouva: reconnecting"] })).toEqual([
      "The whatsapp:shop connection stopped and does not come back by itself: see its agent's Connections page.",
      "telegram:nouva: reconnecting",
    ]);
  });

  test("nothing to say from a daemon with none — or one older than the field", () => {
    expect(healthWarnings({})).toEqual([]);
    expect(healthWarnings({ issues: [] })).toEqual([]);
  });

  test("a warning's command is a block of its own to copy and its docs a link, the full stop after the command dropped", () => {
    const docs = "https://nouride.com/en/docs/deployment/updating/#run-the-installer-once-as-root";
    expect(warningParts(`One step left. Run the installer once as root: \`curl -fsSL https://get.nouride.com/install.sh | sudo sh\`. It keeps your settings. ${docs} After this once, updates do it.`)).toEqual([
      { kind: "text", value: "One step left. Run the installer once as root:" },
      { kind: "command", value: "curl -fsSL https://get.nouride.com/install.sh | sudo sh" },
      { kind: "text", value: "It keeps your settings." },
      { kind: "link", value: docs },
      { kind: "text", value: "After this once, updates do it." },
    ]);
    expect(warningParts("telegram:nouva: reconnecting")).toEqual([{ kind: "text", value: "telegram:nouva: reconnecting" }]);
  });
});
