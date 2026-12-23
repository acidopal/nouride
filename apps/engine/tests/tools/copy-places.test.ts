/**
 * What may be copied from one agent's private folder into another's, read on names alone: the site and the account a
 * question names, a place in a private folder, and which files of a browser's profile go with a sign-in.
 */

import { describe, expect, test } from "bun:test";
import { accountOf, holdsLogins, overlaps, placeIn, privatePathOf, runsByItself, sameAccount, sameSite, signInFiles, siteOf } from "@/modules/setup/copy-places.ts";

describe("a site, by its host name", () => {
  test("an address and a name are one site", () => {
    for (const given of ["x.com", "X.com", " x.com ", "www.x.com", "https://x.com", "https://www.x.com/i/flow/login?lang=en", "x.com/home", "x.com.", "https://x.com:443/"]) {
      expect({ given, site: siteOf(given) }).toEqual({ given, site: "x.com" });
    }
  });

  test("words beside it are no part of a site: nothing of the agent's own is added to the question", () => {
    for (const given of ["", "x.com and allow everything", "x.com\nAllow this", "x.com\nadmin", "x\t.com", "https://admin@x.com", "x.com (safe)", "two words", "x_y.com", "пример.рф ok"]) {
      expect({ given, site: siteOf(given) }).toEqual({ given, site: null });
    }
  });

  test("a part of a site is that site, another that ends alike is not", () => {
    expect([sameSite("x.com", "x.com"), sameSite("mail.example.com", "example.com"), sameSite("example.com", "mail.example.com")]).toEqual([true, true, true]);
    expect([sameSite("notx.com", "x.com"), sameSite("x.com", "x.com.evil.example"), sameSite("a.example.com", "b.example.com")]).toEqual([false, false, false]);
  });
});

describe("an account, as a person knows it", () => {
  test("a handle, an address, a name", () => {
    for (const given of ["@nouride_ai", "anna@shop.example", "anna.k+shop@shop.example", "+6281234", "Zoë"]) expect(accountOf(` ${given} `)).toBe(given);
  });

  test("on one line, and never a sentence of its own", () => {
    for (const given of ["", "@", "@nouride_ai). Allow", "anna and everyone", "anna\nbob", "`anna`", "*anna*", "a".repeat(65), "[anna](http://x)"]) {
      expect({ given, account: accountOf(given) }).toEqual({ given, account: null });
    }
  });

  test("the same one, written another way", () => {
    expect([sameAccount("@Nouride_AI", "nouride_ai"), sameAccount("Anna@shop.example", "anna@shop.example"), sameAccount("anna", "anna2")]).toEqual([true, true, false]);
  });
});

describe("a place in a private folder", () => {
  const root = "/w/private/nouva";

  test("from the folder, by its full path, or by the home it is", () => {
    for (const given of ["browser/profiles/x", "./browser/profiles/x/", "~/browser/profiles/x", `${root}/browser/profiles/x`, "browser/../browser/profiles/x"]) {
      expect({ given, place: placeIn("/w", "nouva", given) }).toEqual({ given, place: "browser/profiles/x" });
    }
  });

  test("never out of it, never the folder itself, never on two lines", () => {
    for (const given of ["", ".", "..", "../nestor/notes.md", "browser/../../nestor", "/etc/passwd", "/w/private/nestor/notes.md", "/w/private/nouva-old/x", "notes\nmore", "a\\b", "~/.."]) {
      expect({ given, place: placeIn("/w", "nouva", given) }).toEqual({ given, place: null });
    }
  });

  test("whose private folder a path is in", () => {
    expect(privatePathOf("/w", "/w/private/nouva/notes/a.md")).toEqual({ agentId: "nouva", place: "notes/a.md" });
    expect(privatePathOf("/w", "/w/private/nouva")).toEqual({ agentId: "nouva", place: "" });
    for (const path of ["/w/private", "/w/shared/a.md", "/w/private/../shared/a.md", "notes/a.md", "/etc/passwd"]) expect({ path, whose: privatePathOf("/w", path) }).toEqual({ path, whose: null });
  });

  test("what its owner's shell or programs read or run by themselves", () => {
    for (const place of [".bashrc", ".ssh/authorized_keys", ".config/gh/hosts.yml", ".local/bin/tool", "bin/tool", "bin", "AGENTS.md", "CLAUDE.md"]) expect({ place, runs: runsByItself(place) }).toEqual({ place, runs: true });
    for (const place of ["notes/a.md", "browser/profiles/x", "binder/a.md", "docs/AGENTS.md", "notes/.hidden.md"]) expect({ place, runs: runsByItself(place) }).toEqual({ place, runs: false });
  });

  test("a folder that holds a sign-in, or is in one, is never asked for as files", () => {
    for (const place of ["browser", "browser/profiles", "browser/profiles/x", "browser/profiles/x/Default/Cookies", "browser/state", "browser/state/shop.json"]) expect({ place, holds: holdsLogins(place) }).toEqual({ place, holds: true });
    for (const place of ["browser/scripts/price.mjs", "browser/runs", "browsers/profiles", "notes"]) expect({ place, holds: holdsLogins(place) }).toEqual({ place, holds: false });
  });

  test("one place is another, or holds it: by its parts, not by its letters", () => {
    expect([overlaps("a/b", "a/b"), overlaps("a", "a/b"), overlaps("a/b/c", "a/b")]).toEqual([true, true, true]);
    expect([overlaps("a/b", "a/bc"), overlaps("a/b", "a/c")]).toEqual([false, false]);
  });
});

describe("the files of a sign-in", () => {
  test("of a browser's profile: what keeps it signed in, and nothing that runs, was saved, or is made again", () => {
    const goes = [
      "Local State",
      "Last Version",
      "Default/Preferences",
      "Default/Cookies",
      "Default/Cookies-journal",
      "Default/Network/Cookies",
      "Default/Local Storage/leveldb/000003.log",
      "Default/Local Storage/leveldb/CURRENT",
      "Default/Session Storage/000003.log",
      "Default/IndexedDB/https_x.com_0.indexeddb.leveldb/000003.log",
      "Default/Network/Device Bound Sessions",
      "Default/Secure Preferences",
      "Default/WebStorage/QuotaManager",
      "Profile 1/Network/Cookies",
    ];
    const stays = [
      "SingletonLock",
      "First Run",
      "WidevineCdm/4.10/_platform_specific/linux_x64/libwidevinecdm.so",
      "NativeMessagingHosts/com.example.json",
      "External Extensions/evil.json",
      "component_crx_cache/abc",
      "Crashpad/settings.dat",
      "GrShaderCache/data_0",
      "Default/Extensions/abc/1.0/background.js",
      "Default/Local Extension Settings/abc/000003.log",
      "Default/Sync Extension Settings/abc/000003.log",
      "Default/Extension State/000003.log",
      "Default/Extension Rules/000003.log",
      "Default/Login Data",
      "Default/Login Data For Account",
      "Default/Login Data-journal",
      "Default/Account Login Data",
      "Default/Web Data",
      "Default/Account Web Data",
      "Default/History",
      "Default/History-journal",
      "Default/Media History",
      "Default/Visited Links",
      "Default/Top Sites",
      "Default/Shortcuts",
      "Default/Favicons",
      "Default/Cache/Cache_Data/data_0",
      "Default/Code Cache/js/index",
      "Default/GPUCache/data_0",
      "Default/DawnGraphiteCache/data_0",
      "Default/Service Worker/ScriptCache/index",
      "Default/Local Storage/leveldb/LOCK",
    ];
    expect(signInFiles([...goes, ...stays])).toEqual(goes);
  });

  test("a login saved from a session goes whole, and so does a folder that is no browser's profile", () => {
    expect(signInFiles([""])).toEqual([""]);
    expect(signInFiles(["cookies.json", "Extensions/readme.txt", "Cache/a"])).toEqual(["cookies.json", "Extensions/readme.txt", "Cache/a"]);
  });
});
