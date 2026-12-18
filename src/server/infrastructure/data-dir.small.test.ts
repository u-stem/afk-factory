import { describe, expect, test } from "bun:test";

import {
  resolveDataHome,
  resolveFactoryDirs,
} from "@/server/infrastructure/data-dir";

const REPOSITORY_ROOT = "/work/afk-factory";
const HOME = "/home/me";

describe("resolveDataHome", () => {
  test("uses XDG_DATA_HOME when it is absolute", () => {
    expect(resolveDataHome({ XDG_DATA_HOME: "/data/xdg" }, HOME)).toBe(
      "/data/xdg/afk-factory",
    );
  });

  test.each<[string, Record<string, string>]>([
    ["XDG_DATA_HOME unset", {}],
    ["relative XDG_DATA_HOME", { XDG_DATA_HOME: "xdg" }],
  ])("falls back to ~/.local/share (%s)", (_case, env) => {
    expect(resolveDataHome(env, HOME)).toBe(
      "/home/me/.local/share/afk-factory",
    );
  });
});

describe("resolveFactoryDirs", () => {
  test("keeps the factory folders out of the repository in production", () => {
    const env = { NODE_ENV: "production" };

    expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
      repos: "/home/me/.local/share/afk-factory/repos",
      runs: "/home/me/.local/share/afk-factory/runs",
      scratch: "/home/me/.local/share/afk-factory/scratch",
      emptyGhConfig: "/home/me/.local/share/afk-factory/gh-empty",
      children: "/home/me/.local/share/afk-factory/children",
      login: "/home/me/.local/share/afk-factory/claude",
    });
  });

  test.each<[string, Record<string, string>]>([
    ["NODE_ENV unset", {}],
    ["development", { NODE_ENV: "development" }],
    ["empty AFK_FACTORY_DATA_DIR", { AFK_FACTORY_DATA_DIR: "" }],
  ])(
    "keeps the development folders next to the data folder (%s)",
    (_case, env) => {
      expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
        repos: "/home/me/.local/share/afk-factory-dev/repos",
        runs: "/home/me/.local/share/afk-factory-dev/runs",
        scratch: "/home/me/.local/share/afk-factory-dev/scratch",
        emptyGhConfig: "/home/me/.local/share/afk-factory-dev/gh-empty",
        children: "/home/me/.local/share/afk-factory-dev/children",
        login: "/home/me/.local/share/afk-factory/claude",
      });
    },
  );

  test("uses XDG_DATA_HOME for the development folders", () => {
    const env = { XDG_DATA_HOME: "/data/xdg" };

    expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
      repos: "/data/xdg/afk-factory-dev/repos",
      runs: "/data/xdg/afk-factory-dev/runs",
      scratch: "/data/xdg/afk-factory-dev/scratch",
      emptyGhConfig: "/data/xdg/afk-factory-dev/gh-empty",
      children: "/data/xdg/afk-factory-dev/children",
      login: "/data/xdg/afk-factory/claude",
    });
  });

  test("ignores a relative XDG_DATA_HOME for the development folders", () => {
    const env = { XDG_DATA_HOME: "xdg" };

    expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME).repos).toBe(
      "/home/me/.local/share/afk-factory-dev/repos",
    );
  });

  test("keeps the development folders out of the repository", () => {
    const { repos, runs, emptyGhConfig } = resolveFactoryDirs(
      {},
      REPOSITORY_ROOT,
      HOME,
    );

    expect(
      [repos, runs, emptyGhConfig].some((dir) =>
        dir.startsWith(REPOSITORY_ROOT),
      ),
    ).toBe(false);
  });

  test("uses XDG_DATA_HOME for the production folders and the login", () => {
    const env = { NODE_ENV: "production", XDG_DATA_HOME: "/data/xdg" };

    expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
      repos: "/data/xdg/afk-factory/repos",
      runs: "/data/xdg/afk-factory/runs",
      scratch: "/data/xdg/afk-factory/scratch",
      emptyGhConfig: "/data/xdg/afk-factory/gh-empty",
      children: "/data/xdg/afk-factory/children",
      login: "/data/xdg/afk-factory/claude",
    });
  });

  test.each([
    ["absolute path", "/tmp/scratch", "/tmp/scratch"],
    ["relative path", "tmp/scratch", "/work/afk-factory/tmp/scratch"],
  ])(
    "puts the folders under AFK_FACTORY_DATA_DIR but keeps the login (%s)",
    (_case, configured, base) => {
      const env = { NODE_ENV: "production", AFK_FACTORY_DATA_DIR: configured };

      expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
        repos: `${base}/repos`,
        runs: `${base}/runs`,
        scratch: `${base}/scratch`,
        emptyGhConfig: `${base}/gh-empty`,
        children: `${base}/children`,
        login: "/home/me/.local/share/afk-factory/claude",
      });
    },
  );
});
