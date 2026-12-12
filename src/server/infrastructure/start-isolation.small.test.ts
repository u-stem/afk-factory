import { describe, expect, test } from "bun:test";

import { checkStartIsolation } from "@/server/infrastructure/start-isolation";

const PRODUCTION = { NODE_ENV: "production" };

describe("checkStartIsolation", () => {
  test.each([
    [
      "both set",
      {
        ...PRODUCTION,
        DATABASE_PATH: "/tmp/x/afk-factory.db",
        AFK_FACTORY_DATA_DIR: "/tmp/x/data",
      },
    ],
    ["neither set", PRODUCTION],
    [
      "both empty",
      { ...PRODUCTION, DATABASE_PATH: "", AFK_FACTORY_DATA_DIR: "" },
    ],
    [
      "NODE_ENV not production, only the data folder set",
      { NODE_ENV: "development", AFK_FACTORY_DATA_DIR: "/tmp/x/data" },
    ],
    [
      "NODE_ENV not production, only the database set",
      { DATABASE_PATH: "/tmp/x/afk-factory.db" },
    ],
    ["NODE_ENV not production, neither set", {}],
  ])("allows the start (%s)", (_case, env) => {
    expect(checkStartIsolation(env)).toEqual({ ok: true });
  });

  test.each([
    [
      "only the data folder set",
      { ...PRODUCTION, AFK_FACTORY_DATA_DIR: "/tmp/x/data" },
    ],
    [
      "only the data folder set and an empty database path",
      { ...PRODUCTION, AFK_FACTORY_DATA_DIR: "/tmp/x/data", DATABASE_PATH: "" },
    ],
    [
      "only the database set",
      { ...PRODUCTION, DATABASE_PATH: "/tmp/x/afk-factory.db" },
    ],
    [
      "only the database set and an empty data folder",
      {
        ...PRODUCTION,
        DATABASE_PATH: "/tmp/x/afk-factory.db",
        AFK_FACTORY_DATA_DIR: "",
      },
    ],
    [
      "only an in-memory database set",
      { ...PRODUCTION, DATABASE_PATH: ":memory:" },
    ],
  ])("refuses the start (%s)", (_case, env) => {
    expect(checkStartIsolation(env).ok).toBe(false);
  });

  test("names both variables and the real database when only the data folder is set", () => {
    const result = checkStartIsolation({
      ...PRODUCTION,
      AFK_FACTORY_DATA_DIR: "/tmp/x/data",
    });

    expect(result).toEqual({
      ok: false,
      message: [
        "Refusing to start in production mode: AFK_FACTORY_DATA_DIR is set but DATABASE_PATH is not.",
        "The database would be the real one in the data home, while repos/, runs/ and scratch/ would be in AFK_FACTORY_DATA_DIR.",
        "Set DATABASE_PATH too (both inside the same temporary folder), or unset AFK_FACTORY_DATA_DIR.",
      ].join("\n"),
    });
  });

  test("names both variables and the real folders when only the database is set", () => {
    const result = checkStartIsolation({
      ...PRODUCTION,
      DATABASE_PATH: "/tmp/x/afk-factory.db",
    });

    expect(result).toEqual({
      ok: false,
      message: [
        "Refusing to start in production mode: DATABASE_PATH is set but AFK_FACTORY_DATA_DIR is not.",
        "repos/, runs/ and scratch/ would be the real ones in the data home, while the database would be DATABASE_PATH.",
        "Set AFK_FACTORY_DATA_DIR too (both inside the same temporary folder), or unset DATABASE_PATH.",
      ].join("\n"),
    });
  });
});
