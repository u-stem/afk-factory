import { describe, expect, test } from "bun:test";

import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";

const REPOSITORY_ROOT = "/work/afk-factory";
const HOME = "/home/me";

describe("resolveDatabasePath", () => {
  test.each([
    ["relative path", "tmp/a.db", "/work/afk-factory/tmp/a.db"],
    ["absolute path", "/var/db/a.db", "/var/db/a.db"],
    ["in-memory database", ":memory:", ":memory:"],
  ])("uses DATABASE_PATH when it is set (%s)", (_case, configured, path) => {
    const env = { DATABASE_PATH: configured, NODE_ENV: "production" };

    expect(resolveDatabasePath(env, REPOSITORY_ROOT, HOME)).toBe(path);
  });

  test.each<[string, Record<string, string>]>([
    ["NODE_ENV unset", {}],
    ["development", { NODE_ENV: "development" }],
    ["test", { NODE_ENV: "test" }],
    ["empty DATABASE_PATH", { DATABASE_PATH: "" }],
  ])("keeps a development database in the repository (%s)", (_case, env) => {
    expect(resolveDatabasePath(env, REPOSITORY_ROOT, HOME)).toBe(
      "/work/afk-factory/data/afk-factory.dev.db",
    );
  });

  test("uses XDG_DATA_HOME in production", () => {
    const env = { NODE_ENV: "production", XDG_DATA_HOME: "/data/xdg" };

    expect(resolveDatabasePath(env, REPOSITORY_ROOT, HOME)).toBe(
      "/data/xdg/afk-factory/afk-factory.db",
    );
  });

  test.each<[string, Record<string, string>]>([
    ["XDG_DATA_HOME unset", { NODE_ENV: "production" }],
    [
      "relative XDG_DATA_HOME",
      { NODE_ENV: "production", XDG_DATA_HOME: "xdg" },
    ],
  ])("falls back to ~/.local/share in production (%s)", (_case, env) => {
    expect(resolveDatabasePath(env, REPOSITORY_ROOT, HOME)).toBe(
      "/home/me/.local/share/afk-factory/afk-factory.db",
    );
  });
});
