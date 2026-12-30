import { describe, expect, test } from "bun:test";

import {
  checkFormerDataHome,
  checkStartIsolation,
} from "@/server/infrastructure/start-isolation";

const PRODUCTION = { NODE_ENV: "production" };

describe("checkStartIsolation", () => {
  test.each([
    [
      "both set",
      {
        ...PRODUCTION,
        DATABASE_PATH: "/tmp/x/afktory.db",
        AFKTORY_DATA_DIR: "/tmp/x/data",
      },
    ],
    ["neither set", PRODUCTION],
    ["both empty", { ...PRODUCTION, DATABASE_PATH: "", AFKTORY_DATA_DIR: "" }],
    [
      "NODE_ENV not production, only the data folder set",
      { NODE_ENV: "development", AFKTORY_DATA_DIR: "/tmp/x/data" },
    ],
    [
      "NODE_ENV not production, only the database set",
      { DATABASE_PATH: "/tmp/x/afktory.db" },
    ],
    ["NODE_ENV not production, neither set", {}],
  ])("allows the start (%s)", (_case, env) => {
    expect(checkStartIsolation(env)).toEqual({ ok: true });
  });

  test.each([
    ["production", PRODUCTION],
    ["development", {}],
  ])(
    "refuses the former name of the data folder variable (%s)",
    (_case, env) => {
      expect(
        checkStartIsolation({ ...env, AFK_FACTORY_DATA_DIR: "/tmp/x/data" }),
      ).toMatchObject({
        ok: false,
        message: expect.stringContaining(
          "AFK_FACTORY_DATA_DIR was renamed to AFKTORY_DATA_DIR",
        ),
      });
    },
  );

  test("ignores an empty value of the former name", () => {
    expect(checkStartIsolation({ AFK_FACTORY_DATA_DIR: "" })).toEqual({
      ok: true,
    });
  });

  test.each([
    [
      "only the data folder set",
      { ...PRODUCTION, AFKTORY_DATA_DIR: "/tmp/x/data" },
    ],
    [
      "only the data folder set and an empty database path",
      { ...PRODUCTION, AFKTORY_DATA_DIR: "/tmp/x/data", DATABASE_PATH: "" },
    ],
    [
      "only the database set",
      { ...PRODUCTION, DATABASE_PATH: "/tmp/x/afktory.db" },
    ],
    [
      "only the database set and an empty data folder",
      {
        ...PRODUCTION,
        DATABASE_PATH: "/tmp/x/afktory.db",
        AFKTORY_DATA_DIR: "",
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
      AFKTORY_DATA_DIR: "/tmp/x/data",
    });

    expect(result).toEqual({
      ok: false,
      message: [
        "Refusing to start in production mode: AFKTORY_DATA_DIR is set but DATABASE_PATH is not.",
        "The database would be the real one in the data home, while repos/, runs/ and scratch/ would be in AFKTORY_DATA_DIR.",
        "Set DATABASE_PATH too (both inside the same temporary folder), or unset AFKTORY_DATA_DIR.",
      ].join("\n"),
    });
  });

  test("names both variables and the real folders when only the database is set", () => {
    const result = checkStartIsolation({
      ...PRODUCTION,
      DATABASE_PATH: "/tmp/x/afktory.db",
    });

    expect(result).toEqual({
      ok: false,
      message: [
        "Refusing to start in production mode: DATABASE_PATH is set but AFKTORY_DATA_DIR is not.",
        "repos/, runs/ and scratch/ would be the real ones in the data home, while the database would be DATABASE_PATH.",
        "Set AFKTORY_DATA_DIR too (both inside the same temporary folder), or unset DATABASE_PATH.",
      ].join("\n"),
    });
  });
});

describe("checkFormerDataHome", () => {
  const FORMER = "/Users/example/.local/share/afk-factory";
  const DATA_HOME = "/Users/example/.local/share/afktory";
  const check = (...existing: readonly string[]) =>
    checkFormerDataHome(DATA_HOME, (path) => existing.includes(path));

  test.each([
    ["the database", `${FORMER}/afk-factory.db`],
    ["the login", `${FORMER}/claude`],
  ])(
    "refuses the start while %s is only in the former place",
    (_case, left) => {
      expect(check(left)).toMatchObject({
        ok: false,
        message: expect.stringContaining(`${left} has not been moved`),
      });
    },
  );

  test("tells where the data goes", () => {
    expect(check(`${FORMER}/afk-factory.db`)).toMatchObject({
      message: expect.stringContaining(`${DATA_HOME}/afktory.db`),
    });
  });

  test.each([
    ["nothing is left", []],
    [
      "everything is in the new place too",
      [
        `${FORMER}/afk-factory.db`,
        `${DATA_HOME}/afktory.db`,
        `${FORMER}/claude`,
        `${DATA_HOME}/claude`,
      ],
    ],
    // 前の版の開発のサーバーが、鍵だけを、前の場所に作り直すことがある。
    ["only the access keys are left", [`${FORMER}/access-keys`]],
  ])("allows the start when %s", (_case, existing) => {
    expect(check(...existing)).toEqual({ ok: true });
  });
});
