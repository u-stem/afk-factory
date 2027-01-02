import { describe, expect, test } from "bun:test";

import {
  resolveDataHome,
  resolveDevelopmentDataHome,
  resolveFactoryDirs,
} from "@/server/infrastructure/data-dir";

const REPOSITORY_ROOT = "/work/afktory";
const HOME = "/home/me";

describe("resolveDataHome", () => {
  test("uses XDG_DATA_HOME when it is absolute", () => {
    expect(resolveDataHome({ XDG_DATA_HOME: "/data/xdg" }, HOME)).toBe(
      "/data/xdg/afktory",
    );
  });

  test.each<[string, Record<string, string>]>([
    ["XDG_DATA_HOME unset", {}],
    ["relative XDG_DATA_HOME", { XDG_DATA_HOME: "xdg" }],
  ])("falls back to ~/.local/share (%s)", (_case, env) => {
    expect(resolveDataHome(env, HOME)).toBe("/home/me/.local/share/afktory");
  });
});

describe("resolveDevelopmentDataHome", () => {
  test("is next to the data folder of production", () => {
    expect(resolveDevelopmentDataHome({}, HOME)).toBe(
      "/home/me/.local/share/afktory-dev",
    );
  });
});

describe("resolveFactoryDirs", () => {
  test("keeps the factory folders out of the repository in production", () => {
    const env = { NODE_ENV: "production" };

    expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
      repos: "/home/me/.local/share/afktory/repos",
      runs: "/home/me/.local/share/afktory/runs",
      scratch: "/home/me/.local/share/afktory/scratch",
      temp: "/home/me/.local/share/afktory/tmp",
      cache: "/home/me/.local/share/afktory/cache",
      emptyGhConfig: "/home/me/.local/share/afktory/gh-empty",
      lentGhLogin: "/home/me/.local/share/afktory/gh-lent",
      children: "/home/me/.local/share/afktory/children",
      login: "/home/me/.local/share/afktory/claude",
      codexLogin: "/home/me/.local/share/afktory/codex",
    });
  });

  test.each<[string, Record<string, string>]>([
    ["NODE_ENV unset", {}],
    ["development", { NODE_ENV: "development" }],
    ["empty AFKTORY_DATA_DIR", { AFKTORY_DATA_DIR: "" }],
  ])(
    "keeps the development folders next to the data folder (%s)",
    (_case, env) => {
      expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
        repos: "/home/me/.local/share/afktory-dev/repos",
        runs: "/home/me/.local/share/afktory-dev/runs",
        scratch: "/home/me/.local/share/afktory-dev/scratch",
        temp: "/home/me/.local/share/afktory-dev/tmp",
        cache: "/home/me/.local/share/afktory-dev/cache",
        emptyGhConfig: "/home/me/.local/share/afktory-dev/gh-empty",
        lentGhLogin: "/home/me/.local/share/afktory-dev/gh-lent",
        children: "/home/me/.local/share/afktory-dev/children",
        login: "/home/me/.local/share/afktory/claude",
        codexLogin: "/home/me/.local/share/afktory/codex",
      });
    },
  );

  test("uses XDG_DATA_HOME for the development folders", () => {
    const env = { XDG_DATA_HOME: "/data/xdg" };

    expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
      repos: "/data/xdg/afktory-dev/repos",
      runs: "/data/xdg/afktory-dev/runs",
      scratch: "/data/xdg/afktory-dev/scratch",
      temp: "/data/xdg/afktory-dev/tmp",
      cache: "/data/xdg/afktory-dev/cache",
      emptyGhConfig: "/data/xdg/afktory-dev/gh-empty",
      lentGhLogin: "/data/xdg/afktory-dev/gh-lent",
      children: "/data/xdg/afktory-dev/children",
      login: "/data/xdg/afktory/claude",
      codexLogin: "/data/xdg/afktory/codex",
    });
  });

  test("ignores a relative XDG_DATA_HOME for the development folders", () => {
    const env = { XDG_DATA_HOME: "xdg" };

    expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME).repos).toBe(
      "/home/me/.local/share/afktory-dev/repos",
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
      repos: "/data/xdg/afktory/repos",
      runs: "/data/xdg/afktory/runs",
      scratch: "/data/xdg/afktory/scratch",
      temp: "/data/xdg/afktory/tmp",
      cache: "/data/xdg/afktory/cache",
      emptyGhConfig: "/data/xdg/afktory/gh-empty",
      lentGhLogin: "/data/xdg/afktory/gh-lent",
      children: "/data/xdg/afktory/children",
      login: "/data/xdg/afktory/claude",
      codexLogin: "/data/xdg/afktory/codex",
    });
  });

  test.each([
    ["absolute path", "/tmp/scratch", "/tmp/scratch"],
    ["relative path", "tmp/scratch", "/work/afktory/tmp/scratch"],
  ])(
    "puts the folders under AFKTORY_DATA_DIR but keeps the login (%s)",
    (_case, configured, base) => {
      const env = { NODE_ENV: "production", AFKTORY_DATA_DIR: configured };

      expect(resolveFactoryDirs(env, REPOSITORY_ROOT, HOME)).toEqual({
        repos: `${base}/repos`,
        runs: `${base}/runs`,
        scratch: `${base}/scratch`,
        temp: `${base}/tmp`,
        cache: `${base}/cache`,
        emptyGhConfig: `${base}/gh-empty`,
        lentGhLogin: `${base}/gh-lent`,
        children: `${base}/children`,
        login: "/home/me/.local/share/afktory/claude",
        codexLogin: "/home/me/.local/share/afktory/codex",
      });
    },
  );
});
