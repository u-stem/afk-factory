import { describe, expect, test } from "bun:test";

import { isRealFactoryPort, previewEnv } from "./preview-env";

const NETWORK = {
  registryUrl: "http://127.0.0.1:1111",
  guardUrl: "http://127.0.0.1:2222",
};

function envFor(port: number) {
  return previewEnv(
    "/tmp/root",
    "/tmp/fakes/bin",
    { PATH: "/usr/bin", HOME: "/home/user", SECRET_TOKEN: "x" },
    NETWORK,
    port,
  );
}

describe("previewEnv", () => {
  test("leaves out the production mode so that the server runs in development", () => {
    expect(envFor(40000)["NODE_ENV"]).toBeUndefined();
  });

  test("passes the port", () => {
    expect(envFor(40000)["PORT"]).toBe("40000");
  });

  test("points the database at the showcase root", () => {
    expect(envFor(40000)["DATABASE_PATH"]).toBe("/tmp/root/afk-factory.db");
  });

  test("points the data directory at the showcase root", () => {
    expect(envFor(40000)["AFK_FACTORY_DATA_DIR"]).toBe("/tmp/root/data");
  });

  test("points the login directory at the showcase root", () => {
    expect(envFor(40000)["XDG_DATA_HOME"]).toBe("/tmp/root/xdg");
  });

  test("puts the fakes first on the path", () => {
    expect(envFor(40000)["PATH"]).toBe("/tmp/fakes/bin:/usr/bin");
  });

  test("does not pass variables outside the allowlist", () => {
    expect(envFor(40000)["SECRET_TOKEN"]).toBeUndefined();
  });

  test.each([23500, 23501, 23509])(
    "refuses the port %d of the real factory",
    (port) => {
      expect(() => envFor(port)).toThrow("real factory");
    },
  );
});

describe("isRealFactoryPort", () => {
  test.each([
    ["the first port", 23500, true],
    ["the last port", 23509, true],
    ["just below the range", 23499, false],
    ["just above the range", 23510, false],
  ])("answers for %s", (_case, port, expected) => {
    expect(isRealFactoryPort(port)).toBe(expected);
  });
});
