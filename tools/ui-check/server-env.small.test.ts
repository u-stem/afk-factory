import { describe, expect, test } from "bun:test";

import { serverEnv } from "./server-env";

const PARENT = {
  PATH: "/usr/bin:/bin",
  HOME: "/home/me",
  USER: "me",
  LANG: "ja_JP.UTF-8",
  TMPDIR: "/tmp/me",
  SHELL: "/bin/zsh",
  GH_TOKEN: "secret",
  CLAUDE_CONFIG_DIR: "/home/me/.claude",
  DATABASE_PATH: "/home/me/afk-factory.db",
};

describe("serverEnv", () => {
  test("passes only the allowed variables and the overrides", () => {
    const env = serverEnv("/tmp/root", "/tmp/root/fakes/bin", PARENT);

    expect(Object.keys(env).sort()).toEqual(
      [
        "AFK_FACTORY_DATA_DIR",
        "DATABASE_PATH",
        "HOME",
        "LANG",
        "NODE_ENV",
        "PATH",
        "PORT",
        "SHELL",
        "TMPDIR",
        "USER",
        "XDG_DATA_HOME",
      ].sort(),
    );
  });

  test("puts the fakes first on the PATH", () => {
    const env = serverEnv("/tmp/root", "/tmp/root/fakes/bin", PARENT);

    expect(env.PATH).toBe("/tmp/root/fakes/bin:/usr/bin:/bin");
  });

  test.each([
    ["DATABASE_PATH", "/tmp/root/afk-factory.db"],
    ["AFK_FACTORY_DATA_DIR", "/tmp/root/data"],
    ["XDG_DATA_HOME", "/tmp/root/xdg"],
  ])("keeps %s inside the throwaway folder", (name, value) => {
    expect(serverEnv("/tmp/root", "/tmp/root/fakes/bin", PARENT)[name]).toBe(
      value,
    );
  });

  test("lets the OS choose the port by default", () => {
    expect(serverEnv("/tmp/root", "/tmp/root/fakes/bin", PARENT).PORT).toBe(
      "0",
    );
  });

  test("uses the given port", () => {
    expect(
      serverEnv("/tmp/root", "/tmp/root/fakes/bin", PARENT, 4173).PORT,
    ).toBe("4173");
  });

  test("leaves out an allowed variable that is not set", () => {
    const env = serverEnv("/tmp/root", "/tmp/root/fakes/bin", {
      PATH: "/usr/bin",
    });

    expect("SHELL" in env).toBe(false);
  });
});
