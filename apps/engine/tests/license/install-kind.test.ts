/** What kind of install this is to its license (`modules/license/install-kind.ts`): each kind is offered its own way to Pro. */

import { describe, expect, test } from "bun:test";
import { hostedFor } from "@/modules/license/index.ts";
import { installKind } from "@/modules/license/install-kind.ts";

const SERVER = { supervisor: "systemd", compiled: true, restartsOnExit: true, installDirWritable: true, installDir: "/srv/nouride" };

describe("how an install becomes Pro", () => {
  test("by itself, where its program is its own to replace and something starts it again", () => {
    expect(installKind(SERVER, {})).toBe("self");
    expect(installKind({ ...SERVER, supervisor: "launchd", installDir: "/Users/p/nouride" }, {})).toBe("self");
  });

  test("by hand, where one of those is not so", () => {
    for (const lacks of [{ compiled: false }, { restartsOnExit: false }, { installDirWritable: false }]) expect(installKind({ ...SERVER, ...lacks }, {})).toBe("by_hand");
  });

  test("a container is one whatever else is true of it: its program comes with its image", () => {
    expect(installKind({ ...SERVER, supervisor: "docker" }, {})).toBe("container");
    expect(installKind({ ...SERVER, supervisor: "docker", restartsOnExit: false }, {})).toBe("container");
  });

  test("Nouride Home's own, on the phone and on the Mac, before anything else says what it is", () => {
    // The Android app starts it and says so; the Mac app runs it as a service of its own, from its own folder.
    expect(installKind({ ...SERVER, supervisor: "external" }, { NOURIDE_SUPERVISOR_MODE: "nouride-home" })).toBe("home_app");
    expect(installKind({ ...SERVER, supervisor: "launchd", installDir: "/Users/p/Library/Application Support/tech.nouverse.nouride.home/nouride" }, {})).toBe("home_app");
    // Another supervisor of somebody's own is none of the app's.
    expect(installKind({ ...SERVER, supervisor: "external" }, { NOURIDE_SUPERVISOR_MODE: "s6" })).toBe("self");
  });
});

describe("a Nouride that Nouverse runs", () => {
  const POD = { KUBERNETES_SERVICE_HOST: "192.0.2.1", INITIAL_ADMIN_USERNAME: "ana@example.com" };

  test("is Pro in a pod, for the account it was made for", () => {
    expect(hostedFor("pro", true, POD)).toEqual({ email: "ana@example.com", name: "" });
  });

  test("with nobody named where its first admin is no Nouverse account", () => {
    expect(hostedFor("pro", false, POD)).toBeNull();
    expect(hostedFor("pro", true, { ...POD, INITIAL_ADMIN_USERNAME: "admin" })).toBeNull();
    expect(hostedFor("pro", true, { KUBERNETES_SERVICE_HOST: "192.0.2.1" })).toBeNull();
  });

  test("and nothing else is: not Community in somebody's own pod, not Pro in their own container", () => {
    expect(hostedFor("basic", true, POD)).toBeUndefined();
    expect(hostedFor("pro", true, { INITIAL_ADMIN_USERNAME: "ana@example.com" })).toBeUndefined();
  });
});
