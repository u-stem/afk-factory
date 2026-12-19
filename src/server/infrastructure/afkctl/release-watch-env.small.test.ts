import { describe, expect, test } from "bun:test";

import { planEnvironment } from "@/cli/service/definition";
import { releaseWatchEnv } from "@/server/infrastructure/afkctl/release-watch-env";

const SHELL = {
  PATH: "/opt/homebrew/bin:/usr/bin",
  HOME: "/Users/example",
  USER: "example",
  LANG: "ja_JP.UTF-8",
  XDG_DATA_HOME: "/Users/example/data",
  XDG_CONFIG_HOME: "/Users/example/config",
  GH_CONFIG_DIR: "/Users/example/gh",
  GH_TOKEN: "token",
  DATABASE_PATH: "/Users/example/afk.db",
  AFK_FACTORY_DATA_DIR: "/Users/example/afk",
  PORT: "23500",
  ANTHROPIC_API_KEY: "key",
  MISE_DATA_DIR: "/Users/example/mise",
};

describe("releaseWatchEnv", () => {
  test("carries every location variable that the service definition carries", () => {
    const { environment } = planEnvironment(SHELL, {
      database: undefined,
      dataDir: undefined,
      port: undefined,
    });
    const env = releaseWatchEnv(SHELL);

    // NODE_ENV は、定義が足すもので、サーバーの環境にある。ここでは確かめない。
    expect(
      Object.entries(environment)
        .filter(([name]) => name !== "NODE_ENV")
        .filter(([name, value]) => env[name] !== value),
    ).toEqual([]);
  });

  test("passes the variables that the children of the server get", () => {
    expect(releaseWatchEnv(SHELL)).toMatchObject({
      HOME: "/Users/example",
      USER: "example",
    });
  });

  test("passes the gh login", () => {
    expect(releaseWatchEnv(SHELL)).toMatchObject({
      GH_TOKEN: "token",
      GH_CONFIG_DIR: "/Users/example/gh",
    });
  });

  test.each([
    "DATABASE_PATH",
    "AFK_FACTORY_DATA_DIR",
    "PORT",
    "ANTHROPIC_API_KEY",
    "MISE_DATA_DIR",
  ])("does not pass %s", (name) => {
    expect(name in releaseWatchEnv(SHELL)).toBe(false);
  });

  test("leaves out a location variable that is not set", () => {
    expect("XDG_DATA_HOME" in releaseWatchEnv({ PATH: "/usr/bin" })).toBe(
      false,
    );
  });
});
