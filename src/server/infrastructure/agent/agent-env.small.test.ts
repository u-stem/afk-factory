import { describe, expect, test } from "bun:test";

import {
  agentEnv,
  agentShellEnv,
  agentTelemetryEnv,
  sandboxedAgentEnv,
} from "@/server/infrastructure/agent/agent-env";

function envFrom(
  env: Readonly<Record<string, string | undefined>>,
  disableGitHooks = true,
  readsMiseConfig = true,
) {
  return agentEnv({
    disableGitHooks,
    readsMiseConfig,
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

  test("drops the folders of PATH that the working folder would resolve", () => {
    expect(
      envFrom({ PATH: ".:/usr/bin:node_modules/.bin::bin:/bin" })["PATH"],
    ).toBe("/usr/bin:/bin");
  });

  test("leaves PATH out when the server has none", () => {
    expect(envFrom({ HOME: "/home/me" })["PATH"]).toBeUndefined();
  });

  test("trusts the mise config files under the runs folder", () => {
    expect(envFrom({ PATH: "/usr/bin" })["MISE_TRUSTED_CONFIG_PATHS"]).toBe(
      "/data/runs",
    );
  });

  test("ignores no mise config file when it trusts them", () => {
    expect(
      envFrom({ PATH: "/usr/bin" })["MISE_IGNORED_CONFIG_PATHS"],
    ).toBeUndefined();
  });

  test("ignores the mise config files under the runs folder when told not to read them", () => {
    expect(envFrom({}, true, false)["MISE_IGNORED_CONFIG_PATHS"]).toBe(
      "/data/runs",
    );
  });

  test("trusts no mise config file when told not to read them", () => {
    expect(
      envFrom({}, true, false)["MISE_TRUSTED_CONFIG_PATHS"],
    ).toBeUndefined();
  });

  test("passes four git config entries to the agent", () => {
    expect(envFrom({})["GIT_CONFIG_COUNT"]).toBe("4");
  });

  test("passes one git config entry to the command runner", () => {
    expect(envFrom({}, false)["GIT_CONFIG_COUNT"]).toBe("1");
  });

  test("leaves the git hooks path out of the command runner", () => {
    expect(envFrom({}, false)["GIT_CONFIG_KEY_1"]).toBeUndefined();
  });

  test("leaves the automatic git maintenance out of the command runner", () => {
    expect(envFrom({}, false)["GIT_CONFIG_KEY_2"]).toBeUndefined();
  });

  test("keeps claude from expanding the file mentions in a prompt", () => {
    expect(envFrom({})["CLAUDE_CODE_DISABLE_FILE_MENTIONS"]).toBe("1");
  });

  test("disables the background tasks of the agent", () => {
    expect(envFrom({})["CLAUDE_CODE_DISABLE_BACKGROUND_TASKS"]).toBe("1");
  });

  test("disables the background tasks of the command runner", () => {
    expect(envFrom({}, false)["CLAUDE_CODE_DISABLE_BACKGROUND_TASKS"]).toBe(
      "1",
    );
  });

  test("gives the foreground Bash commands 10 minutes by default", () => {
    expect(envFrom({})["BASH_DEFAULT_TIMEOUT_MS"]).toBe("600000");
  });

  test("lets the foreground Bash commands ask for up to 30 minutes", () => {
    expect(envFrom({})["BASH_MAX_TIMEOUT_MS"]).toBe("1800000");
  });

  test("gives the command runner the same Bash time limits", () => {
    const env = envFrom({}, false);

    expect([
      env["BASH_DEFAULT_TIMEOUT_MS"],
      env["BASH_MAX_TIMEOUT_MS"],
    ]).toEqual(["600000", "1800000"]);
  });

  test("keeps the turbo cache in the working folder", () => {
    expect(envFrom({}, false)["TURBO_CACHE_DIR"]).toBe(".turbo/cache");
  });

  test("empties the git credential helper", () => {
    const env = envFrom({});

    expect([env["GIT_CONFIG_KEY_0"], env["GIT_CONFIG_VALUE_0"]]).toEqual([
      "credential.helper",
      "",
    ]);
  });

  test("points the git hooks path at /dev/null", () => {
    const env = envFrom({});

    expect([env["GIT_CONFIG_KEY_1"], env["GIT_CONFIG_VALUE_1"]]).toEqual([
      "core.hooksPath",
      "/dev/null",
    ]);
  });

  test("turns off the automatic git gc of the agent", () => {
    const env = envFrom({});

    expect([env["GIT_CONFIG_KEY_2"], env["GIT_CONFIG_VALUE_2"]]).toEqual([
      "gc.auto",
      "0",
    ]);
  });

  test("turns off the automatic git maintenance of the agent", () => {
    const env = envFrom({});

    expect([env["GIT_CONFIG_KEY_3"], env["GIT_CONFIG_VALUE_3"]]).toEqual([
      "maintenance.auto",
      "false",
    ]);
  });
});

describe("sandboxedAgentEnv", () => {
  test("keeps the turbo cache in the working folder", () => {
    const env = sandboxedAgentEnv({
      disableGitHooks: false,
      readsMiseConfig: true,
      runsDir: "/data/runs",
    });

    expect(env["TURBO_CACHE_DIR"]).toBe(".turbo/cache");
  });
});

describe("agentTelemetryEnv", () => {
  const TARGET = {
    endpoint: "http://127.0.0.1:23500/agent-telemetry",
    token: "launch-token-1",
  };

  test("passes exactly the five variables that send the logs", () => {
    expect(agentTelemetryEnv(TARGET)).toEqual({
      CLAUDE_CODE_ENABLE_TELEMETRY: "1",
      OTEL_LOGS_EXPORTER: "otlp",
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT:
        "http://127.0.0.1:23500/agent-telemetry",
      OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer launch-token-1",
    });
  });

  test("turns on no exporter for the metrics and the traces", () => {
    expect(
      Object.keys(agentTelemetryEnv(TARGET)).filter((name) =>
        /METRICS|TRACES/.test(name),
      ),
    ).toEqual([]);
  });

  test("sets no flag that adds the prompts or the tool details to the logs", () => {
    expect(
      Object.keys(agentTelemetryEnv(TARGET)).filter((name) =>
        name.startsWith("OTEL_LOG_"),
      ),
    ).toEqual([]);
  });

  test("leaves the variables out of the environment of the command runner", () => {
    expect(
      Object.keys(envFrom({}, false)).filter((name) =>
        /^(OTEL_|CLAUDE_CODE_ENABLE_TELEMETRY)/.test(name),
      ),
    ).toEqual([]);
  });

  test("leaves the variables out of the environment of the agent itself", () => {
    expect(
      Object.keys(envFrom({})).filter((name) =>
        /^(OTEL_|CLAUDE_CODE_ENABLE_TELEMETRY)/.test(name),
      ),
    ).toEqual([]);
  });
});

describe("agentShellEnv", () => {
  test("passes the shell of the Bash tool and the file it reads before each command", () => {
    expect(agentShellEnv("/run/ext")).toEqual({
      CLAUDE_CODE_SHELL: "/bin/zsh",
      SHELL: "/bin/zsh",
      CLAUDE_ENV_FILE: "/run/ext/shell-env.sh",
    });
  });

  test("leaves the variables out of the environment of the command runner", () => {
    expect(
      Object.keys(envFrom({}, false)).filter((name) =>
        /^(CLAUDE_CODE_SHELL|CLAUDE_ENV_FILE)$/.test(name),
      ),
    ).toEqual([]);
  });

  test("leaves the variables out of the environment of the agent itself", () => {
    expect(
      Object.keys(envFrom({})).filter((name) =>
        /^(CLAUDE_CODE_SHELL|CLAUDE_ENV_FILE)$/.test(name),
      ),
    ).toEqual([]);
  });
});
