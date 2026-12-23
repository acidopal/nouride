/**
 * Test Connection on a provider's form sends what a save would: the extra headers the form holds, and on a saved
 * provider its name, so the server tests with the key and the header values the form left as saved. The form sent the
 * address and the key alone, and asked for the key again before it would test a provider it already held.
 */

import { describe, expect, test } from "bun:test";
import { answer, enabled, press, recordPosts, renderPage, type, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const extra = (host: HTMLElement) => [...host.querySelectorAll("details")].find((details) => details.querySelector("summary")?.textContent?.includes("Extra headers")) as HTMLDetailsElement | undefined;
const lines = (host: HTMLElement) => extra(host)?.querySelector<HTMLTextAreaElement>("textarea") ?? null;
const field = (host: HTMLElement, label: string) => [...host.querySelectorAll("label")].find((element) => element.textContent?.trim().startsWith(label))?.querySelector<HTMLInputElement>("input") ?? null;
const button = (host: HTMLElement, label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent?.trim() === label);
const SAVED = { name: "work", kind: "openai", baseUrl: "https://gateway.example/v1", apiKeySecret: "work_api_key", hasCredential: true, builtIn: false, headers: { "x-gateway-team": null } };

describe("Test Connection, on the Models page", () => {
  test("a new provider is tested with the headers typed in the form, and says what the service offers", async () => {
    answer({});
    const posted = recordPosts({ "/providers/probe": { status: 200, body: { ok: true, models: ["model-a", "model-b"] } } });
    try {
      await renderPage("/models", async (host) => {
        await eventually(() => [...host.querySelectorAll("button")].some((one) => one.textContent?.includes("Add Provider")), 3_000, "the Models page");
        [...host.querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent?.includes("Add Provider"))!.click();
        await eventually(() => extra(host) !== undefined, 3_000, "the form");
        // No key, nothing to test with: a new provider has none saved.
        expect(button(host, "Test Connection")!.disabled).toBe(true);
        type(field(host, "Base URL")!, "https://gateway.example/v1");
        type(field(host, "API Key")!, " typed-key ");
        type(lines(host)!, "x-gateway-team: team-a\nx-session-id: {session}");
        await enabled(host, "Test Connection");
        press(host, "Test Connection");
        await eventually(() => host.textContent?.includes("Connected: it offers 2 models.") === true, 3_000, "the answer");
        expect(posted.posts).toEqual([
          { path: "/providers/probe", body: { kind: "openai", baseUrl: "https://gateway.example/v1", apiKey: "typed-key", headers: { "x-gateway-team": "team-a", "x-session-id": "{session}" } } },
        ]);
      });
    } finally {
      posted.restore();
    }
  });

  test("a service with one model is said to offer 1 model, and one with none, 0 models", async () => {
    // It read "it offers 1 models" (the dev sandbox, a service with one model).
    const said = async (models: string[]) => {
      answer({});
      const posted = recordPosts({ "/providers/probe": { status: 200, body: { ok: true, models } } });
      let line: string | undefined;
      try {
        await renderPage("/models", async (host) => {
          await eventually(() => [...host.querySelectorAll("button")].some((one) => one.textContent?.includes("Add Provider")), 3_000, "the Models page");
          [...host.querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent?.includes("Add Provider"))!.click();
          await eventually(() => extra(host) !== undefined, 3_000, "the form");
          type(field(host, "Base URL")!, "https://gateway.example/v1");
          type(field(host, "API Key")!, "typed-key");
          await enabled(host, "Test Connection");
          press(host, "Test Connection");
          await eventually(() => host.textContent?.includes("Connected: it offers") === true, 3_000, "the answer");
          line = /Connected: it offers[^.]*\./.exec(host.textContent ?? "")?.[0];
        });
      } finally {
        posted.restore();
      }
      return line;
    };
    expect(await said(["model-a"])).toBe("Connected: it offers 1 model.");
    expect(await said([])).toBe("Connected: it offers 0 models.");
    expect(await said(["model-a", "model-b", "model-c"])).toBe("Connected: it offers 3 models.");
  });

  test("a saved provider is tested as it stands, with no key typed: its name goes, and a header's line with no value as saved", async () => {
    answer({ "/providers": { status: 200, body: { providers: [SAVED], editable: true } } });
    const posted = recordPosts({
      "/providers/probe": { status: 200, body: { ok: false, models: [], error: "the saved key is sent only to the address it was saved for", plain: "The saved key is only sent to the address it was saved for. Type the key to test this address." } },
    });
    try {
      await renderPage("/models", async (host) => {
        await eventually(() => button(host, "Edit") !== undefined, 3_000, "the saved provider");
        press(host, "Edit");
        await eventually(() => extra(host) !== undefined, 3_000, "its form");
        expect(lines(host)!.value).toBe("x-gateway-team:");
        expect(field(host, "API Key")!.value).toBe("");
        expect(button(host, "Test Connection")!.disabled).toBe(false);
        press(host, "Test Connection");
        await eventually(() => posted.posts.length > 0, 3_000, "the test");
        expect(posted.posts).toEqual([{ path: "/providers/probe", body: { kind: "openai", baseUrl: "https://gateway.example/v1", apiKey: "", headers: { "x-gateway-team": null }, name: "work" } }]);
        // What the server would not ask with is said in its words for the page.
        await eventually(() => host.textContent?.includes("The saved key is only sent to the address it was saved for. Type the key to test this address.") === true, 3_000, "why nothing was asked");
        // No address, nothing to test.
        type(field(host, "Base URL")!, "");
        await eventually(() => button(host, "Test Connection")!.disabled, 2_000, "the button off with no address");
      });
    } finally {
      posted.restore();
    }
  });
});

describe("Test Connection, in the first-run setup", () => {
  test("goes with the extra headers the form holds", async () => {
    answer({ "/setup/state": { status: 200, body: { complete: false, hasAdmin: true, hasUser: true, hasProvider: false, hasAgent: false } } });
    const posted = recordPosts({ "/setup/probe": { status: 200, body: { ok: true, models: ["glm-5.3"] } } });
    try {
      await renderPage("/setup", async (host) => {
        await eventually(() => extra(host) !== undefined, 3_000, "the setup's key form");
        type(field(host, "API Key")!, "typed-key");
        type(lines(host)!, "x-gateway-team: team-a");
        await enabled(host, "Test Connection");
        press(host, "Test Connection");
        await eventually(() => posted.posts.length > 0, 3_000, "the test");
        expect(posted.posts[0]).toEqual({ path: "/setup/probe", body: { kind: "openai", base_url: "https://api.openai.com/v1", api_key: "typed-key", headers: { "x-gateway-team": "team-a" } } });
      });
    } finally {
      posted.restore();
    }
  });
});
