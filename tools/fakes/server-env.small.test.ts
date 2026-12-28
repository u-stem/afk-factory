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
  HTTPS_PROXY: "http://proxy.example:8080",
  AFK_FACTORY_NPM_REGISTRY_URL: "https://registry.npmjs.org",
};

const NETWORK = {
  registryUrl: "http://127.0.0.1:4873",
  guardUrl: "http://127.0.0.1:4874",
};

function envOf(parent: Readonly<Record<string, string | undefined>> = PARENT) {
  return serverEnv("/tmp/root", "/tmp/root/fakes/bin", parent, NETWORK);
}

describe("serverEnv", () => {
  test("passes only the allowed variables and the overrides", () => {
    expect(Object.keys(envOf()).sort()).toEqual(
      [
        "AFK_FACTORY_AFKCTL_PATH",
        "AFK_FACTORY_DATA_DIR",
        "AFK_FACTORY_NPM_REGISTRY_URL",
        "AFK_FACTORY_OPENER_PATH",
        "AFK_FACTORY_TAILSCALE_PATH",
        "AFK_FACTORY_VERSION_OVERRIDE",
        "ALL_PROXY",
        "DATABASE_PATH",
        "HOME",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "LANG",
        "NODE_ENV",
        "NO_PROXY",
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
    expect(envOf().PATH).toBe("/tmp/root/fakes/bin:/usr/bin:/bin");
  });

  test.each([
    ["DATABASE_PATH", "/tmp/root/afk-factory.db"],
    ["AFK_FACTORY_DATA_DIR", "/tmp/root/data"],
    ["XDG_DATA_HOME", "/tmp/root/xdg"],
  ])("keeps %s inside the throwaway folder", (name, value) => {
    expect(envOf()[name]).toBe(value);
  });

  test("lets the OS choose the port by default", () => {
    expect(envOf().PORT).toBe("0");
  });

  test("uses the given port", () => {
    expect(
      serverEnv("/tmp/root", "/tmp/root/fakes/bin", PARENT, NETWORK, 4173).PORT,
    ).toBe("4173");
  });

  test("leaves out an allowed variable that is not set", () => {
    expect("SHELL" in envOf({ PATH: "/usr/bin" })).toBe(false);
  });

  test("points the npm registry at the fake one, not at the one of the parent", () => {
    expect(envOf().AFK_FACTORY_NPM_REGISTRY_URL).toBe(NETWORK.registryUrl);
  });

  test("gives the server a fixed version, not the one of the checkout", () => {
    expect(envOf().AFK_FACTORY_VERSION_OVERRIDE).toBe(
      "v0.2.0@0123456789abcdef0123456789abcdef01234567",
    );
  });

  test("always gives the server the fake afkctl, from the folder of the fakes", () => {
    expect(envOf().AFK_FACTORY_AFKCTL_PATH).toBe("/tmp/root/fakes/bin/afkctl");
  });

  // 偽の afkctl は、更新の記録を、`XDG_DATA_HOME` の隣の `data` に書く。サーバーは、`AFK_FACTORY_DATA_DIR` から読む。
  test("puts the data folder next to XDG_DATA_HOME, where the fake afkctl writes the record of an update", () => {
    const env = envOf();

    expect([env.XDG_DATA_HOME, env.AFK_FACTORY_DATA_DIR]).toEqual([
      "/tmp/root/xdg",
      "/tmp/root/data",
    ]);
  });

  test("gives the server the fake opener, so that no test opens the browser of the user", () => {
    expect(envOf().AFK_FACTORY_OPENER_PATH).toBe("/tmp/root/fakes/bin/open");
  });

  test("points at the fake tailscale, never at the one of the user", () => {
    expect(envOf().AFK_FACTORY_TAILSCALE_PATH).toBe(
      "/tmp/root/fakes/bin/tailscale",
    );
  });

  test("does not take the afkctl of the parent", () => {
    expect(
      envOf({ ...PARENT, AFK_FACTORY_AFKCTL_PATH: "/real/bin/afkctl" })
        .AFK_FACTORY_AFKCTL_PATH,
    ).toBe("/tmp/root/fakes/bin/afkctl");
  });

  test.each(["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"])(
    "sends %s through the network guard, not through the proxy of the parent",
    (name) => {
      expect(envOf()[name]).toBe(NETWORK.guardUrl);
    },
  );

  test("keeps every spelling of the loopback address out of the proxy", () => {
    expect(envOf().NO_PROXY).toBe("127.0.0.1,localhost,[::1],::1");
  });
});
