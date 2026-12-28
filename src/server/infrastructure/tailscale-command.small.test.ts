import { describe, expect, test } from "bun:test";

import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";
import {
  phoneTunnelCommand,
  resolveTailscaleCommand,
  TAILSCALE_PATH_VARIABLE,
} from "@/server/infrastructure/tailscale-command";

const HOMEBREW = "/opt/homebrew/bin/tailscale";
const only = (path: string) => (candidate: string) => candidate === path;

describe("resolveTailscaleCommand", () => {
  test.each([
    HOMEBREW,
    "/usr/local/bin/tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  ])("finds %s", (path) => {
    expect(resolveTailscaleCommand({}, only(path))).toBe(path);
  });

  test("is undefined when it is not installed", () => {
    expect(resolveTailscaleCommand({}, () => false)).toBeUndefined();
  });

  // 見本と e2e のサーバーが、利用者の Tailscale を読まないため。
  test("does not look for the real one in a server with a fixed version", () => {
    const env = { [VERSION_OVERRIDE_VARIABLE]: "v0.0.0" };

    expect(resolveTailscaleCommand(env, () => true)).toBeUndefined();
  });

  test("takes the given one first", () => {
    const env = {
      [VERSION_OVERRIDE_VARIABLE]: "v0.0.0",
      [TAILSCALE_PATH_VARIABLE]: "/fakes/tailscale",
    };

    expect(resolveTailscaleCommand(env, () => true)).toBe("/fakes/tailscale");
  });
});

describe("phoneTunnelCommand", () => {
  const SOCKET = "/data/phone/23500.sock";

  test.each([
    ["not_served", `sudo ${HOMEBREW} serve --bg unix:${SOCKET}`],
    ["public", `sudo ${HOMEBREW} funnel reset`],
    ["shared", `${HOMEBREW} serve status`],
  ] as const)("is what the owner runs next when it is %s", (kind, command) => {
    expect(phoneTunnelCommand(kind, HOMEBREW, SOCKET)).toBe(command);
  });

  test.each([
    "missing",
    "signed_out",
    "no_owner",
    "no_https",
    "ready",
  ] as const)("is nothing when it is %s, which no command helps", (kind) => {
    expect(phoneTunnelCommand(kind, HOMEBREW, SOCKET)).toBeNull();
  });

  test("quotes a path that a shell would split", () => {
    expect(
      phoneTunnelCommand("not_served", HOMEBREW, "/my data/it's.sock"),
    ).toBe(`sudo ${HOMEBREW} serve --bg 'unix:/my data/it'\\''s.sock'`);
  });
});
