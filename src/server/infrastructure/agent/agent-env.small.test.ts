import { describe, expect, test } from "bun:test";

import { agentEnv } from "@/server/infrastructure/agent/agent-env";

function envFrom(env: Readonly<Record<string, string | undefined>>) {
  return agentEnv({
    env,
    loginDir: "/data/claude",
    emptyGhConfig: "/data/gh-empty",
    runsDir: "/data/runs",
  });
}

describe("agentEnv", () => {
  test("drops the mise install folders from PATH", () => {
    const path = [
      "/home/me/.local/share/mise/installs/bun/1.4.5/bin",
      "/home/me/.local/share/mise/shims",
      "/home/me/.local/share/mise/installs/gh/2.106.0/bin",
      "/usr/bin",
    ].join(":");

    expect(envFrom({ PATH: path })["PATH"]).toBe(
      "/home/me/.local/share/mise/shims:/usr/bin",
    );
  });

  test("leaves PATH out when the server has none", () => {
    expect(envFrom({ HOME: "/home/me" })["PATH"]).toBeUndefined();
  });

  test("trusts the mise config files under the runs folder", () => {
    expect(envFrom({ PATH: "/usr/bin" })["MISE_TRUSTED_CONFIG_PATHS"]).toBe(
      "/data/runs",
    );
  });
});
