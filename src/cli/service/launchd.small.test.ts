import { describe, expect, test } from "bun:test";

import { CliError } from "@/cli/errors";
import type { LaunchctlResult } from "@/cli/service/launchctl-print";
import { createLaunchdBackend, type LaunchctlRun } from "@/cli/service/launchd";
import { renderPlist, SERVICE_LABEL } from "@/cli/service/plist";
import { rejection } from "@/cli/service/rejection.test-support";

const OK: LaunchctlResult = { code: 0, stdout: "", stderr: "" };
const NOT_LOADED: LaunchctlResult = {
  code: 113,
  stdout: "Bad request.\n",
  stderr:
    'Could not find service "afk-factory.server" in domain for user gui: 501\n',
};
const NO_DOMAIN: LaunchctlResult = {
  code: 112,
  stdout: "Bad request.\n",
  stderr: "Could not find domain for user gui: 501\n",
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
      (await rejection(backendWith(launchctl.run).kick())).message,
    ).toContain(
      "launchctl kickstart gui/501/afk-factory.server が失敗しました",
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
      print: NOT_LOADED,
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

describe("kick", () => {
  test("has no restart that kills the service with a signal of its own", () => {
    expect("restart" in backendWith(fakeLaunchctl().run)).toBe(false);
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
      runs: undefined,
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

describe("a missing login session", () => {
  test("says so when print finds no domain", async () => {
    const launchctl = fakeLaunchctl({ print: NO_DOMAIN });

    expect(
      (await rejection(backendWith(launchctl.run).inspect())).message,
    ).toContain("ログインのセッション（gui/501）が見つかりません");
  });

  test("does not take it for a service that is not loaded", async () => {
    const launchctl = fakeLaunchctl({ print: NO_DOMAIN });

    expect(
      await rejection(backendWith(launchctl.run).inspect()),
    ).toBeInstanceOf(CliError);
  });

  test("says so when start finds no domain", async () => {
    const launchctl = fakeLaunchctl({ enable: NO_DOMAIN });

    expect(
      (await rejection(backendWith(launchctl.run).start())).message,
    ).toContain("ログインのセッション");
  });

  test("does not pretend that unload worked when no domain is found", async () => {
    const launchctl = fakeLaunchctl({ bootout: NO_DOMAIN, print: NO_DOMAIN });

    expect(
      (await rejection(backendWith(launchctl.run).unload())).message,
    ).toContain("ログインのセッション");
  });

  test("tells where to run the command", async () => {
    const launchctl = fakeLaunchctl({ print: NO_DOMAIN });
    const error = await rejection(backendWith(launchctl.run).inspect());

    expect(error instanceof CliError ? error.hint : "").toContain("SSH");
  });
});

// 実機の、失敗の出力の写し。
describe("failures as launchctl printed them on a real Mac", () => {
  const ALREADY_LOADED: LaunchctlResult = {
    code: 5,
    stdout: "",
    stderr:
      "Bootstrap failed: 5: Input/output error\nTry re-running the command as root for richer errors.\n",
  };
  const NOT_LOADED_BOOTOUT: LaunchctlResult = {
    code: 3,
    stdout: "",
    stderr: "Boot-out failed: 3: No such process\n",
  };

  test("quotes both lines of a bootstrap that finds the job already loaded", async () => {
    const launchctl = fakeLaunchctl({ bootstrap: ALREADY_LOADED });

    expect(
      (await rejection(backendWith(launchctl.run).start())).message,
    ).toContain("Input/output error Try re-running the command as root");
  });

  test("enables the label before it bootstraps, because a disabled label fails the same way", async () => {
    const launchctl = fakeLaunchctl();
    await backendWith(launchctl.run).start();

    expect(launchctl.calls.map((call) => call.args[0])).toEqual([
      "enable",
      "bootstrap",
    ]);
  });

  test("takes a bootout of a job that is not loaded as done, after it looked", async () => {
    const launchctl = fakeLaunchctl({
      bootout: NOT_LOADED_BOOTOUT,
      print: NOT_LOADED,
    });

    expect(await backendWith(launchctl.run).unload()).toBeUndefined();
  });

  test("looks with print before it believes a bootout that failed", async () => {
    const launchctl = fakeLaunchctl({
      bootout: NOT_LOADED_BOOTOUT,
      print: NOT_LOADED,
    });
    await backendWith(launchctl.run).unload();

    expect(launchctl.calls.map((call) => call.args[0])).toEqual([
      "bootout",
      "print",
    ]);
  });

  test("reads a kickstart that succeeds without output", async () => {
    const launchctl = fakeLaunchctl();

    expect(await backendWith(launchctl.run).kick()).toBeUndefined();
  });
});

// 更新を裏で動かす job。サービスとは別のラベルで、LaunchAgents には置かない。
describe("the update job", () => {
  const JOB_TARGET = "gui/501/afk-factory.update";
  const FINISHED_PRINT: LaunchctlResult = {
    code: 0,
    stdout: [
      "gui/501/afk-factory.update = {",
      "\tstate = not running",
      "\truns = 1",
      "\tlast exit code = 0",
      "}",
    ].join("\n"),
    stderr: "",
  };

  function jobWith(answers: Readonly<Record<string, LaunchctlResult>> = {}) {
    const launchctl = fakeLaunchctl(answers);
    return { job: backendWith(launchctl.run).updateJob, launchctl };
  }

  test("keeps the plist in the folder of the logs, not in LaunchAgents", () => {
    expect(jobWith().job.unitPath).toBe(
      "/Users/example/Library/Logs/afk-factory/update.plist",
    );
  });

  test("writes the output to update.log beside the log of the server", () => {
    expect(jobWith().job.logPath).toBe(
      "/Users/example/Library/Logs/afk-factory/update.log",
    );
  });

  test("tells the command that boots its registration out by hand", () => {
    expect(jobWith().job.removeCommand).toBe(
      "launchctl bootout gui/501/afk-factory.update",
    );
  });

  test("renders a one-shot plist with the label of the job and its log", () => {
    const definition = {
      programArguments: ["/usr/bin/caffeinate", "-i", "/r/bin/afktory"],
      workingDirectory: "/r",
      environment: { PATH: "/usr/bin" },
    };

    expect(jobWith().job.render(definition)).toBe(
      renderPlist({
        ...definition,
        label: "afk-factory.update",
        logPath: "/Users/example/Library/Logs/afk-factory/update.log",
        oneShot: true,
      }),
    );
  });

  test("looks at its own label, not at the label of the service", async () => {
    const { job, launchctl } = jobWith({ print: NOT_LOADED });

    await job.inspect();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["print", JOB_TARGET],
    ]);
  });

  test("is absent when launchd does not know the label", async () => {
    expect(await jobWith({ print: NOT_LOADED }).job.inspect()).toEqual({
      kind: "absent",
    });
  });

  test("is running with the pid that launchd reports", async () => {
    const running: LaunchctlResult = {
      code: 0,
      stdout:
        "gui/501/afk-factory.update = {\n\tstate = running\n\tpid = 88\n}\n",
      stderr: "",
    };

    expect(await jobWith({ print: running }).job.inspect()).toEqual({
      kind: "running",
      pid: 88,
    });
  });

  test("is finished when it is registered, not running, and ran once", async () => {
    expect(await jobWith({ print: FINISHED_PRINT }).job.inspect()).toEqual({
      kind: "finished",
      exit: "0",
    });
  });

  test("is unknown while the first run is still scheduled", async () => {
    const scheduled: LaunchctlResult = {
      code: 0,
      stdout:
        "gui/501/afk-factory.update = {\n\tstate = spawn scheduled\n\truns = 0\n\tlast exit code = (never exited)\n}\n",
      stderr: "",
    };

    expect(await jobWith({ print: scheduled }).job.inspect()).toEqual({
      kind: "unknown",
    });
  });

  test("is unknown when the output cannot be read", async () => {
    const odd: LaunchctlResult = {
      code: 0,
      stdout: "gui/501/afk-factory.update = {\n\tsomething = else\n}\n",
      stderr: "",
    };

    expect(await jobWith({ print: odd }).job.inspect()).toEqual({
      kind: "unknown",
    });
  });

  test("is unknown when it is not running and the number of runs is not printed", async () => {
    const noRuns: LaunchctlResult = {
      code: 0,
      stdout: "gui/501/afk-factory.update = {\n\tstate = not running\n}\n",
      stderr: "",
    };

    expect(await jobWith({ print: noRuns }).job.inspect()).toEqual({
      kind: "unknown",
    });
  });

  test("fails when launchctl fails for another reason", async () => {
    const busy: LaunchctlResult = {
      code: 1,
      stdout: "",
      stderr: "launchd is busy",
    };

    expect(
      (await rejection(jobWith({ print: busy }).job.inspect())).message,
    ).toContain("launchd is busy");
  });

  test("starts with a bootstrap of its own plist and nothing else", async () => {
    const { job, launchctl } = jobWith();

    await job.start();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      [
        "bootstrap",
        "gui/501",
        "/Users/example/Library/Logs/afk-factory/update.plist",
      ],
    ]);
  });

  test("fails with the output of launchctl when the bootstrap fails", async () => {
    const { job } = jobWith({
      bootstrap: {
        code: 5,
        stdout: "",
        stderr: "Bootstrap failed: 5: Input/output error",
      },
    });

    expect((await rejection(job.start())).message).toContain(
      "Input/output error",
    );
  });

  test("removes its own label with a bootout", async () => {
    const { job, launchctl } = jobWith();

    await job.remove();

    expect(launchctl.calls.map((call) => call.args)).toEqual([
      ["bootout", JOB_TARGET],
    ]);
  });

  test("takes a bootout of a label that is gone as done", async () => {
    const { job } = jobWith({
      bootout: {
        code: 3,
        stdout: "",
        stderr: "Boot-out failed: 3: No such process",
      },
      print: NOT_LOADED,
    });

    expect(await job.remove()).toBeUndefined();
  });
});
