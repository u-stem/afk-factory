import { describe, expect, test } from "bun:test";
import { dirname } from "node:path";

import {
  DEFAULT_PORT,
  FACTORY_PORTS,
  locationsOf,
  parsePort,
} from "@/cli/service/definition";
import { agentPath } from "@/cli/service/tools";
import { agentEnv } from "@/server/infrastructure/agent/agent-env";
import { resolveFactoryDirs } from "@/server/infrastructure/data-dir";
import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import {
  DEVELOPMENT_PORT,
  PRODUCTION_PORT,
  resolveListenPort,
  WORKTREE_PORT_COUNT,
} from "@/server/infrastructure/listen-port";

// 層の規則で、CLI は server の内側を import できない。
// 場所の決め方と、エージェントの PATH の決め方は、CLI に写している。
// 写しが、サーバーの決め方と食い違っていないかを、ここで突き合わせる。
const ROOT = "/Users/example/repo";
const HOME = "/Users/example";

describe("locationsOf", () => {
  test.each([
    ["defaults", {}],
    ["absolute XDG_DATA_HOME", { XDG_DATA_HOME: "/Users/example/xdg" }],
    ["relative XDG_DATA_HOME", { XDG_DATA_HOME: "xdg" }],
    [
      "both locations",
      { DATABASE_PATH: "/t/a.db", AFK_FACTORY_DATA_DIR: "/t/d" },
    ],
    [
      "relative locations",
      { DATABASE_PATH: "data/a.db", AFK_FACTORY_DATA_DIR: "data" },
    ],
    ["empty locations", { DATABASE_PATH: "", AFK_FACTORY_DATA_DIR: "" }],
  ])("agrees with the server on the database (%s)", (_case, extra) => {
    const environment = { NODE_ENV: "production", ...extra };

    expect(locationsOf(environment, ROOT, HOME).database).toBe(
      resolveDatabasePath(environment, ROOT, HOME),
    );
  });

  test.each([
    ["defaults", {}],
    ["absolute XDG_DATA_HOME", { XDG_DATA_HOME: "/Users/example/xdg" }],
    ["relative XDG_DATA_HOME", { XDG_DATA_HOME: "xdg" }],
    ["a data folder", { AFK_FACTORY_DATA_DIR: "/t/d" }],
    ["a relative data folder", { AFK_FACTORY_DATA_DIR: "data" }],
  ])("agrees with the server on the data folder (%s)", (_case, extra) => {
    const environment = { NODE_ENV: "production", ...extra };

    expect(locationsOf(environment, ROOT, HOME).dataDir).toBe(
      dirname(resolveFactoryDirs(environment, ROOT, HOME).repos),
    );
  });

  test.each([
    ["defaults", {}],
    ["absolute XDG_DATA_HOME", { XDG_DATA_HOME: "/Users/example/xdg" }],
    ["a data folder", { AFK_FACTORY_DATA_DIR: "/t/d" }],
  ])("agrees with the server on the login folder (%s)", (_case, extra) => {
    const environment = { NODE_ENV: "production", ...extra };

    expect(locationsOf(environment, ROOT, HOME).login).toBe(
      resolveFactoryDirs(environment, ROOT, HOME).login,
    );
  });
});

describe("the port", () => {
  test("has the default of the production server", () => {
    expect(DEFAULT_PORT).toBe(PRODUCTION_PORT);
  });

  test.each(["1", "23500", "65535", "0", "65536", "x", "01", "1e3", " 80"])(
    "agrees with the server on %j",
    (text) => {
      const server = (() => {
        try {
          return resolveListenPort(
            { PORT: text, NODE_ENV: "production" },
            false,
          );
        } catch {
          return undefined;
        }
      })();

      // サーバーは 0 を受ける(OS が空きポートを選ぶ)。サービスは受けない。
      expect(parsePort(text)).toBe(server === 0 ? undefined : server);
    },
  );
});

describe("FACTORY_PORTS", () => {
  test("starts at the production port", () => {
    expect(FACTORY_PORTS[0]).toBe(PRODUCTION_PORT);
  });

  test("ends at the last port of the worktrees of bun dev", () => {
    expect(FACTORY_PORTS.at(-1)).toBe(DEVELOPMENT_PORT + WORKTREE_PORT_COUNT);
  });

  test("has no gap", () => {
    expect(FACTORY_PORTS).toEqual(
      Array.from(
        {
          length: DEVELOPMENT_PORT + WORKTREE_PORT_COUNT - PRODUCTION_PORT + 1,
        },
        (_, index) => PRODUCTION_PORT + index,
      ),
    );
  });
});

describe("agentPath", () => {
  test.each([
    ["/usr/bin:/bin"],
    ["/Users/example/.local/share/mise/installs/bun/1.4.5/bin:/usr/bin"],
    ["/a/mise/installs/x:/b:/c/mise/installs/y/bin:/d"],
    ["/Users/example/.local/share/mise/shims:/usr/bin"],
    ["/mise/installs"],
    [""],
  ])("agrees with the server on %j", (path) => {
    const env = agentEnv({
      env: { PATH: path },
      loginDir: "/l",
      emptyGhConfig: "/e",
      runsDir: "/r",
      disableGitHooks: false,
    });

    expect(agentPath(path)).toBe(env["PATH"] ?? "unset");
  });
});
