import { describe, expect, test } from "bun:test";

import { childEnv } from "@/server/infrastructure/process/child-env";

describe("childEnv", () => {
  test.each(["PATH", "HOME", "USER", "LANG", "TMPDIR", "SHELL"])(
    "passes the allowed variable through (%s)",
    (name) => {
      expect(childEnv({ [name]: "value" }, {})).toEqual({ [name]: "value" });
    },
  );

  test.each([
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "ANTHROPIC_API_KEY",
    "SSH_AUTH_SOCK",
    "GIT_CONFIG_GLOBAL",
  ])("drops a variable that is not allowed (%s)", (name) => {
    expect(childEnv({ PATH: "/bin", [name]: "secret" }, {})).toEqual({
      PATH: "/bin",
    });
  });

  test("leaves out an allowed variable that the base does not have", () => {
    expect(childEnv({ PATH: "/bin", HOME: undefined }, {})).toEqual({
      PATH: "/bin",
    });
  });

  test("adds the extra variables", () => {
    expect(childEnv({ PATH: "/bin" }, { GIT_TERMINAL_PROMPT: "0" })).toEqual({
      PATH: "/bin",
      GIT_TERMINAL_PROMPT: "0",
    });
  });

  test("puts the extra variables over the base", () => {
    expect(childEnv({ HOME: "/home/me" }, { HOME: "/tmp/home" })).toEqual({
      HOME: "/tmp/home",
    });
  });
});
