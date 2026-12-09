import { describe, expect, test } from "bun:test";

import { GH_PINNED_ENV, ghQueryEnv } from "@/server/infrastructure/gh/gh-env";

describe("ghQueryEnv", () => {
  test("passes the environment of the server on", () => {
    expect(ghQueryEnv({ PATH: "/bin", HOME: "/home/a" })).toMatchObject({
      PATH: "/bin",
      HOME: "/home/a",
    });
  });

  test("passes the tokens on, so that gh can sign in", () => {
    expect(
      ghQueryEnv({ GH_TOKEN: "token-a", GITHUB_TOKEN: "token-b" }),
    ).toMatchObject({ GH_TOKEN: "token-a", GITHUB_TOKEN: "token-b" });
  });

  test("overrides the variables that the factory pins", () => {
    expect(
      ghQueryEnv({ GH_HOST: "ghe.example", LC_ALL: "ja_JP" }),
    ).toMatchObject(GH_PINNED_ENV);
  });

  test("leaves out the variables that were not set", () => {
    expect(
      Object.keys(ghQueryEnv({ ONLY: "x", GONE: undefined })),
    ).not.toContain("GONE");
  });

  test.each([
    ["GH_FORCE_TTY", "1"],
    ["GH_DEBUG", "api"],
    ["GH_DEBUG", "1"],
    ["DEBUG", "1"],
    ["GODEBUG", "http2debug=2"],
  ])(
    "leaves out %s=%s, which makes gh log requests or terminal output",
    (name, value) => {
      expect(Object.keys(ghQueryEnv({ [name]: value }))).not.toContain(name);
    },
  );

  test("keeps the other variables when it leaves a debug variable out", () => {
    expect(ghQueryEnv({ GH_DEBUG: "api", PATH: "/bin" })).toMatchObject({
      PATH: "/bin",
    });
  });
});
