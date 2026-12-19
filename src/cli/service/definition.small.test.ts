import { describe, expect, test } from "bun:test";

import {
  carriedEnvironment,
  DEFAULT_PORT,
  locationsOf,
  parsePort,
  planEnvironment,
  SERVER_ENTRY,
} from "@/cli/service/definition";

const ENV = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/Users/example" };
const NONE = { database: undefined, dataDir: undefined, port: undefined };

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

describe("planEnvironment", () => {
  test("always sets production mode and the captured PATH", () => {
    expect(planEnvironment(ENV, NONE).environment).toEqual({
      NODE_ENV: "production",
      PATH: "/usr/local/bin:/usr/bin:/bin",
    });
  });

  test("copies LANG and the three location variables when they are set", () => {
    const plan = planEnvironment(
      {
        ...ENV,
        LANG: "ja_JP.UTF-8",
        XDG_DATA_HOME: "/Users/example/data",
        XDG_CONFIG_HOME: "/Users/example/config",
        GH_CONFIG_DIR: "/Users/example/gh",
      },
      NONE,
    );

    expect(plan.environment).toEqual({
      NODE_ENV: "production",
      PATH: ENV.PATH,
      LANG: "ja_JP.UTF-8",
      XDG_DATA_HOME: "/Users/example/data",
      XDG_CONFIG_HOME: "/Users/example/config",
      GH_CONFIG_DIR: "/Users/example/gh",
    });
  });

  test("leaves out variables that are empty", () => {
    expect(
      planEnvironment({ ...ENV, LANG: "", XDG_DATA_HOME: "" }, NONE)
        .environment,
    ).toEqual({ NODE_ENV: "production", PATH: ENV.PATH });
  });

  test("does not copy a location variable that is a relative path", () => {
    const plan = planEnvironment({ ...ENV, XDG_CONFIG_HOME: "config" }, NONE);

    expect(plan.environment["XDG_CONFIG_HOME"]).toBeUndefined();
  });

  test("names the relative variable it did not copy", () => {
    const plan = planEnvironment({ ...ENV, GH_CONFIG_DIR: "gh" }, NONE);

    expect(plan.notCopiedRelative).toEqual(["GH_CONFIG_DIR"]);
  });

  test.each(["GH_TOKEN", "GITHUB_TOKEN", "ANTHROPIC_API_KEY"])(
    "never copies %s",
    (name) => {
      const plan = planEnvironment({ ...ENV, [name]: "secret-value" }, NONE);

      expect(JSON.stringify(plan.environment)).not.toContain("secret-value");
    },
  );

  test("names the tokens that it did not copy", () => {
    const plan = planEnvironment(
      { ...ENV, GH_TOKEN: "x", ANTHROPIC_API_KEY: "y", GITHUB_TOKEN: "" },
      NONE,
    );

    expect(plan.notCopiedTokens).toEqual(["GH_TOKEN", "ANTHROPIC_API_KEY"]);
  });

  test("does not copy DATABASE_PATH or AFK_FACTORY_DATA_DIR from the shell", () => {
    const plan = planEnvironment(
      {
        ...ENV,
        DATABASE_PATH: "/Users/example/other.db",
        AFK_FACTORY_DATA_DIR: "/Users/example/other",
        PORT: "9999",
      },
      NONE,
    );

    expect(plan.environment).toEqual({
      NODE_ENV: "production",
      PATH: ENV.PATH,
    });
  });

  test("writes the locations and the port given by flags", () => {
    const plan = planEnvironment(ENV, {
      database: "/Users/example/t/afk.db",
      dataDir: "/Users/example/t/data",
      port: "23999",
    });

    expect(plan.environment).toEqual({
      NODE_ENV: "production",
      PATH: ENV.PATH,
      DATABASE_PATH: "/Users/example/t/afk.db",
      AFK_FACTORY_DATA_DIR: "/Users/example/t/data",
      PORT: "23999",
    });
  });

  test("refuses to run without a PATH", () => {
    expect(refusal(() => planEnvironment({ HOME: "/h" }, NONE))).toContain(
      "PATH",
    );
  });

  test("refuses an empty PATH", () => {
    expect(refusal(() => planEnvironment({ PATH: "" }, NONE))).toContain(
      "PATH",
    );
  });

  test("refuses a PATH that XML cannot carry", () => {
    expect(
      refusal(() => planEnvironment({ PATH: "/bin:\u0001" }, NONE)),
    ).toContain("PATH");
  });

  test("refuses a captured variable that XML cannot carry", () => {
    expect(
      refusal(() => planEnvironment({ ...ENV, LANG: "a\u0002" }, NONE)),
    ).toContain("LANG");
  });

  test("refuses --database without --data-dir", () => {
    expect(
      refusal(() =>
        planEnvironment(ENV, { ...NONE, database: "/Users/example/a.db" }),
      ),
    ).toContain("一緒に");
  });

  test("refuses --data-dir without --database", () => {
    expect(
      refusal(() =>
        planEnvironment(ENV, { ...NONE, dataDir: "/Users/example/d" }),
      ),
    ).toContain("一緒に");
  });

  test.each([
    ["--database", { database: "a.db", dataDir: "/Users/example/d" }],
    ["--data-dir", { database: "/Users/example/a.db", dataDir: "d" }],
  ])("refuses a relative path for %s", (name, flags) => {
    expect(
      refusal(() => planEnvironment(ENV, { ...NONE, ...flags })),
    ).toContain(name);
  });

  test("refuses a path that XML cannot carry", () => {
    expect(
      refusal(() =>
        planEnvironment(ENV, {
          ...NONE,
          database: "/Users/example/a\u0001.db",
          dataDir: "/Users/example/d",
        }),
      ),
    ).toContain("--database");
  });

  test("refuses a data folder that XML cannot carry", () => {
    expect(
      refusal(() =>
        planEnvironment(ENV, {
          ...NONE,
          database: "/Users/example/a.db",
          dataDir: "/Users/example/d\u0001",
        }),
      ),
    ).toContain("--data-dir");
  });

  test.each(["0", "65536", "abc", "-1", "1.5", "", " 80", "080"])(
    "refuses --port %j",
    (port) => {
      expect(refusal(() => planEnvironment(ENV, { ...NONE, port }))).toContain(
        "--port",
      );
    },
  );
});

describe("planEnvironment and the PATH", () => {
  test("drops empty entries", () => {
    expect(
      planEnvironment({ PATH: "/usr/bin::/bin:" }, NONE).environment["PATH"],
    ).toBe("/usr/bin:/bin");
  });

  test("drops relative entries", () => {
    expect(
      planEnvironment({ PATH: "bin:/usr/bin:./tools:../x" }, NONE).environment[
        "PATH"
      ],
    ).toBe("/usr/bin");
  });

  test("counts what it dropped", () => {
    expect(
      planEnvironment({ PATH: "bin:/usr/bin::/bin" }, NONE).droppedPathEntries,
    ).toBe(2);
  });

  test("counts nothing when every entry is absolute", () => {
    expect(planEnvironment(ENV, NONE).droppedPathEntries).toBe(0);
  });

  test("gives the cleaned PATH for the tool check", () => {
    expect(planEnvironment({ PATH: "bin:/usr/bin" }, NONE).path).toBe(
      "/usr/bin",
    );
  });

  test("refuses a PATH without an absolute entry", () => {
    expect(refusal(() => planEnvironment({ PATH: "bin:." }, NONE))).toBe(
      "PATH に、絶対パスの要素がありません。",
    );
  });

  test("refuses a bad character in an entry that it would have dropped", () => {
    expect(
      refusal(() => planEnvironment({ PATH: "/bin:\u0001x" }, NONE)),
    ).toContain("書けない文字");
  });
});

describe("planEnvironment and what the flags are for", () => {
  test("names the variables of the shell that need a flag", () => {
    const plan = planEnvironment(
      {
        ...ENV,
        DATABASE_PATH: "/x/a.db",
        AFK_FACTORY_DATA_DIR: "/x/d",
        PORT: "9999",
      },
      NONE,
    );

    expect(plan.notCopiedWithoutFlag).toEqual([
      { name: "DATABASE_PATH", flag: "--database" },
      { name: "AFK_FACTORY_DATA_DIR", flag: "--data-dir" },
      { name: "PORT", flag: "--port" },
    ]);
  });

  test("does not name a variable whose flag was given", () => {
    const plan = planEnvironment(
      { ...ENV, DATABASE_PATH: "/x/a.db", PORT: "9999" },
      { database: "/y/a.db", dataDir: "/y/d", port: "23999" },
    );

    expect(plan.notCopiedWithoutFlag).toEqual([]);
  });

  test("names nothing when the shell has none of them", () => {
    expect(planEnvironment(ENV, NONE).notCopiedWithoutFlag).toEqual([]);
  });

  test("does not name an empty variable", () => {
    expect(
      planEnvironment({ ...ENV, PORT: "" }, NONE).notCopiedWithoutFlag,
    ).toEqual([]);
  });
});

describe("parsePort", () => {
  test.each([
    ["1", 1],
    ["23500", 23500],
    ["65535", 65535],
  ])("reads %s", (text, expected) => {
    expect(parsePort(text)).toBe(expected);
  });

  test.each(["0", "65536", "x", "", "01", "1e3"])("rejects %j", (text) => {
    expect(parsePort(text)).toBeUndefined();
  });
});

describe("locationsOf", () => {
  test("uses the default places in the home", () => {
    expect(
      locationsOf(
        { NODE_ENV: "production" },
        "/Users/example/repo",
        "/Users/example",
      ),
    ).toEqual({
      database: "/Users/example/.local/share/afk-factory/afk-factory.db",
      dataDir: "/Users/example/.local/share/afk-factory",
      login: "/Users/example/.local/share/afk-factory/claude",
      port: DEFAULT_PORT,
    });
  });

  test("follows XDG_DATA_HOME when it is absolute", () => {
    expect(
      locationsOf({ XDG_DATA_HOME: "/Users/example/x" }, "/r", "/Users/example")
        .dataDir,
    ).toBe("/Users/example/x/afk-factory");
  });

  test("ignores XDG_DATA_HOME when it is relative", () => {
    expect(
      locationsOf({ XDG_DATA_HOME: "x" }, "/r", "/Users/example").dataDir,
    ).toBe("/Users/example/.local/share/afk-factory");
  });

  test("uses DATABASE_PATH and AFK_FACTORY_DATA_DIR when they are set", () => {
    expect(
      locationsOf(
        { DATABASE_PATH: "/t/a.db", AFK_FACTORY_DATA_DIR: "/t/d" },
        "/r",
        "/Users/example",
      ),
    ).toEqual({
      database: "/t/a.db",
      dataDir: "/t/d",
      login: "/Users/example/.local/share/afk-factory/claude",
      port: DEFAULT_PORT,
    });
  });

  test("resolves a relative path against the checkout, as the server does", () => {
    expect(
      locationsOf({ DATABASE_PATH: "data/a.db" }, "/Users/example/repo", "/h")
        .database,
    ).toBe("/Users/example/repo/data/a.db");
  });

  test("reads PORT", () => {
    expect(locationsOf({ PORT: "23999" }, "/r", "/h").port).toBe(23999);
  });

  test("falls back to the default port when PORT cannot be read", () => {
    expect(locationsOf({ PORT: "x" }, "/r", "/h").port).toBe(DEFAULT_PORT);
  });
});

describe("SERVER_ENTRY", () => {
  test("is the file that bun start runs", () => {
    expect(SERVER_ENTRY).toBe("src/server/main.ts");
  });
});

// 更新の job が運ぶ環境。サービスの定義が運ぶ変数のうち、場所と言語だけである。
describe("carriedEnvironment", () => {
  const SHELL = {
    PATH: "/opt/homebrew/bin:/usr/bin",
    HOME: "/Users/example",
    LANG: "ja_JP.UTF-8",
    XDG_DATA_HOME: "/Users/example/data",
    XDG_CONFIG_HOME: "/Users/example/config",
    GH_CONFIG_DIR: "/Users/example/gh",
    GH_TOKEN: "token",
    GITHUB_TOKEN: "token",
    ANTHROPIC_API_KEY: "key",
  };

  test("carries every variable that the definition copies from the shell", () => {
    const { environment } = planEnvironment(SHELL, NONE);

    expect(Object.keys(carriedEnvironment(environment)).toSorted()).toEqual(
      Object.keys(environment)
        .filter((name) => name !== "NODE_ENV")
        .toSorted(),
    );
  });

  test("leaves out the mode of the server and the places of its data", () => {
    const { environment } = planEnvironment(SHELL, {
      database: "/Users/example/a.db",
      dataDir: "/Users/example/data",
      port: "23999",
    });

    expect(Object.keys(carriedEnvironment(environment)).toSorted()).toEqual([
      "GH_CONFIG_DIR",
      "LANG",
      "PATH",
      "XDG_CONFIG_HOME",
      "XDG_DATA_HOME",
    ]);
  });

  test("leaves out a token even when a hand-edited definition holds one", () => {
    expect(
      carriedEnvironment({
        PATH: "/usr/bin",
        GH_TOKEN: "token",
        GITHUB_TOKEN: "token",
        ANTHROPIC_API_KEY: "key",
      }),
    ).toEqual({ PATH: "/usr/bin" });
  });

  test("leaves out a variable that the definition does not carry", () => {
    expect(carriedEnvironment({ PATH: "/usr/bin" })).toEqual({
      PATH: "/usr/bin",
    });
  });
});
