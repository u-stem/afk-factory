import { describe, expect, test } from "bun:test";

import { CliError } from "@/cli/errors";
import type { LaunchctlResult } from "@/cli/service/launchctl-print";
import { createLaunchdBackend, type LaunchctlRun } from "@/cli/service/launchd";
import { renderPlist, SERVICE_LABEL } from "@/cli/service/plist";
import { rejection } from "@/cli/service/rejection.test-support";

const OK: LaunchctlResult = { code: 0, stdout: "", stderr: "" };
const NOT_LOADED: LaunchctlResult = {
  code: 113,
  stdout: "",
  stderr:
    'Could not find service "afk-factory.server" in domain for user gui: 501',
};
const LOADED_PRINT: LaunchctlResult = {
  code: 0,
  stdout: "gui/501/afk-factory.server = {\n\tstate = running\n\tpid = 77\n}\n",
  stderr: "",
};

/** 呼ばれた引数を記録し、先頭の動詞ごとに決めた答えを返す、偽の `launchctl`。 */
function fakeLaunchctl(
  answers: Readonly<Record<string, LaunchctlResult>> = {},
) {
  const calls: { args: readonly string[]; timeoutMs: number }[] = [];
  const run: LaunchctlRun = async (args, timeoutMs) => {
    calls.push({ args, timeoutMs });
    return answers[args[0] ?? ""] ?? OK;
  };
  return { run, calls };
}

function backendWith(run: LaunchctlRun) {
  return createLaunchdBackend({ run, uid: 501, home: "/Users/example" });
}

describe("createLaunchdBackend", () => {
  test("puts the plist in the LaunchAgents folder of the home", () => {
    expect(backendWith(fakeLaunchctl().run).unitPath).toBe(
      `/Users/example/Library/LaunchAgents/${SERVICE_LABEL}.plist`,
    );
  });

  test("puts the log in the Logs folder of the home", () => {
    expect(backendWith(fakeLaunchctl().run).logPath).toBe(
      "/Users/example/Library/Logs/afk-factory/server.log",
    );
  });

  test("renders a plist that names the label and the log", () => {
    const text = backendWith(fakeLaunchctl().run).render({
      programArguments: ["/b/bun", "src/server/main.ts"],
      workingDirectory: "/r",
      environment: { NODE_ENV: "production" },
    });

    expect(text).toBe(
      renderPlist({
        label: SERVICE_LABEL,
        programArguments: ["/b/bun", "src/server/main.ts"],
        workingDirectory: "/r",
        environment: { NODE_ENV: "production" },
        logPath: "/Users/example/Library/Logs/afk-factory/server.log",
      }),
    );
  });

  test("describes a plist it rendered", () => {
    const backend = backendWith(fakeLaunchctl().run);
    const definition = {
      programArguments: ["/b/bun", "src/server/main.ts"],
      workingDirectory: "/r",
      environment: { NODE_ENV: "production" },
    };

    expect(backend.describe(backend.render(definition))).toEqual({
      ...definition,
      logPath: backend.logPath,
    });
  });

  test("does not describe text that is not a plist", () => {
    expect(backendWith(fakeLaunchctl().run).describe("x")).toBeUndefined();
  });
});

describe("start", () => {
  test("enables the service and then bootstraps the plist", async () => {
    const launchctl = fakeLaunchctl();

    await backendWith(launchctl.run).start();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["enable", `gui/501/${SERVICE_LABEL}`],
      [
        "bootstrap",
        "gui/501",
        `/Users/example/Library/LaunchAgents/${SERVICE_LABEL}.plist`,
      ],
    ]);
  });

  test("fails with the output of launchctl when bootstrap fails", async () => {
    const launchctl = fakeLaunchctl({
      bootstrap: {
        code: 5,
        stdout: "",
        stderr: "Bootstrap failed: 5: Input/output error",
      },
    });

    expect(
      (await rejection(backendWith(launchctl.run).start())).message,
    ).toContain("Input/output error");
  });

  test("fails when enable fails", async () => {
    const launchctl = fakeLaunchctl({
      enable: { code: 1, stdout: "", stderr: "denied" },
    });

    expect(await rejection(backendWith(launchctl.run).start())).toBeInstanceOf(
      CliError,
    );
  });
});

describe("a failure without output", () => {
  test("says that there was no output", async () => {
    const launchctl = fakeLaunchctl({
      kickstart: { code: 1, stdout: "", stderr: "" },
    });

    expect(
      (await rejection(backendWith(launchctl.run).kick())).message,
    ).toContain("(no output)");
  });

  test("names the whole command that failed", async () => {
    const launchctl = fakeLaunchctl({
      kickstart: { code: 1, stdout: "", stderr: "x" },
    });

    expect(
      (await rejection(backendWith(launchctl.run).restart())).message,
    ).toContain(
      "launchctl kickstart -k gui/501/afk-factory.server が失敗しました",
    );
  });
});

describe("stop", () => {
  test("disables the service and then boots it out", async () => {
    const launchctl = fakeLaunchctl();

    await backendWith(launchctl.run).stop();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["disable", `gui/501/${SERVICE_LABEL}`],
      ["bootout", `gui/501/${SERVICE_LABEL}`],
    ]);
  });

  test("waits long enough for the server to end", async () => {
    const launchctl = fakeLaunchctl();

    await backendWith(launchctl.run).stop();

    expect(launchctl.calls[1]?.timeoutMs).toBeGreaterThanOrEqual(90_000);
  });

  test("does not fail when the service was not loaded", async () => {
    const launchctl = fakeLaunchctl({
      bootout: {
        code: 3,
        stdout: "",
        stderr: "Boot-out failed: 3: No such process",
      },
    });

    expect(await backendWith(launchctl.run).stop()).toBeUndefined();
  });
});

describe("unload", () => {
  test("boots the service out without disabling it", async () => {
    const launchctl = fakeLaunchctl();

    await backendWith(launchctl.run).unload();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["bootout", `gui/501/${SERVICE_LABEL}`],
    ]);
  });

  test("does not fail when the message is unfamiliar but the service is gone", async () => {
    const launchctl = fakeLaunchctl({
      bootout: {
        code: 5,
        stdout: "",
        stderr: "Boot-out failed: 5: Input/output error",
      },
      print: NOT_LOADED,
    });

    expect(await backendWith(launchctl.run).unload()).toBeUndefined();
  });

  test("fails when the service is still loaded after a failed bootout", async () => {
    const launchctl = fakeLaunchctl({
      bootout: {
        code: 5,
        stdout: "",
        stderr: "Boot-out failed: 5: Input/output error",
      },
      print: LOADED_PRINT,
    });

    expect(
      (await rejection(backendWith(launchctl.run).unload())).message,
    ).toContain("Input/output error");
  });
});

describe("restart and kick", () => {
  test("kills and restarts with kickstart -k", async () => {
    const launchctl = fakeLaunchctl();

    await backendWith(launchctl.run).restart();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["kickstart", "-k", `gui/501/${SERVICE_LABEL}`],
    ]);
  });

  test("starts a loaded service with kickstart", async () => {
    const launchctl = fakeLaunchctl();

    await backendWith(launchctl.run).kick();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["kickstart", `gui/501/${SERVICE_LABEL}`],
    ]);
  });
});

describe("inspect", () => {
  test("asks launchctl print about the service", async () => {
    const launchctl = fakeLaunchctl({ print: LOADED_PRINT });

    await backendWith(launchctl.run).inspect();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["print", `gui/501/${SERVICE_LABEL}`],
    ]);
  });

  test("reports a running service with its pid", async () => {
    const launchctl = fakeLaunchctl({ print: LOADED_PRINT });

    expect(await backendWith(launchctl.run).inspect()).toEqual({
      loaded: true,
      running: true,
      pid: 77,
      lastExit: undefined,
    });
  });

  test("reports a service that is not loaded", async () => {
    const launchctl = fakeLaunchctl({ print: NOT_LOADED });

    expect(await backendWith(launchctl.run).inspect()).toEqual({
      loaded: false,
    });
  });

  test("fails when launchctl fails for another reason", async () => {
    const launchctl = fakeLaunchctl({
      print: { code: 1, stdout: "", stderr: "Operation not permitted" },
    });

    expect(
      (await rejection(backendWith(launchctl.run).inspect())).message,
    ).toContain("Operation not permitted");
  });

  test("strips control characters from the output that it quotes", async () => {
    const launchctl = fakeLaunchctl({
      print: { code: 1, stdout: "", stderr: "bad \u001b[31mred" },
    });

    expect(
      (await rejection(backendWith(launchctl.run).inspect())).message,
    ).toContain("bad [31mred");
  });
});
