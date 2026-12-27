import { describe, expect, test } from "bun:test";

import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";
import {
  phoneServeCommand,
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

describe("phoneServeCommand", () => {
  test("is what the owner runs once in a terminal", () => {
    expect(phoneServeCommand(HOMEBREW, "/data/phone/23500.sock")).toBe(
      `sudo ${HOMEBREW} serve --bg unix:/data/phone/23500.sock`,
    );
  });

  test("quotes a path that a shell would split", () => {
    expect(phoneServeCommand(HOMEBREW, "/my data/it's.sock")).toBe(
      `sudo ${HOMEBREW} serve --bg 'unix:/my data/it'\\''s.sock'`,
    );
  });
});
