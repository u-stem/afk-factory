import { describe, expect, test } from "bun:test";

import { cli } from "@/cli/fakes.test-support";
import { fakeHost, HOME, ROOT } from "@/cli/service/service.test-support";

const UNIT = `${HOME}/Library/LaunchAgents/afk-factory.server.plist`;
const LOG = `${HOME}/Library/Logs/afk-factory/server.log`;
const TARGET = "gui/501/afk-factory.server";

// インストール済みの plist の見本は、`install` が書いたものを使う。
async function installedText(): Promise<string> {
  const fake = fakeHost();
  await cli(["service", "install"], {}, { service: fake.host });
  return fake.memory.texts.get(UNIT) ?? "";
}

async function run(
  argv: readonly string[],
  options: Parameters<typeof fakeHost>[0] = {},
) {
  const fake = fakeHost(options);
  const result = await cli(["service", ...argv], {}, { service: fake.host });
  return { ...result, fake };
}

describe("afktory service", () => {
  test("asks for the operation when there is none", async () => {
    const result = await run([]);

    expect(result.code).toBe(2);
  });

  test("refuses an operation that it does not know", async () => {
    const result = await run(["reboot"]);

    expect(result.stderr).toContain("知らない操作です: reboot");
  });

  test("lists the operations when it does not know one", async () => {
    const result = await run(["reboot"]);

    expect(result.stderr).toContain(
      "install、uninstall、start、stop、restart、status、logs",
    );
  });

  test("refuses an extra argument", async () => {
    const result = await run(["status", "now"]);

    expect(result.code).toBe(2);
  });

  test.each([
    ["start", ["--now"]],
    ["status", ["--port", "23999"]],
    ["logs", ["--now"]],
    ["install", ["-f"]],
    ["stop", ["--json"]],
    ["uninstall", ["--database", "/Users/example/a.db"]],
  ])("refuses an option that %s does not take", async (operation, extra) => {
    const result = await run([operation ?? "", ...extra]);

    expect(result.code).toBe(2);
  });

  test("names the operation that does not take the option", async () => {
    const result = await run(["start", "--now"]);

    expect(result.stderr).toContain("--now は、start では使えません。");
  });

  test("shows help for the command", async () => {
    const result = await run(["--help"]);

    expect(result.stdout).toContain("afktory service");
  });

  test("does not call the server", async () => {
    const result = await run(["status"]);

    expect(result.calls).toEqual([]);
  });

  test("does not mind an unusable AFK_FACTORY_URL", async () => {
    const fake = fakeHost();
    const result = await cli(
      ["service", "status"],
      {},
      { service: fake.host, env: { AFK_FACTORY_URL: "http://example.com" } },
    );

    expect(result.stderr).not.toContain("AFK_FACTORY_URL");
  });
});

describe("afktory service on an unsupported platform", () => {
  test.each([
    "install",
    "uninstall",
    "start",
    "stop",
    "restart",
    "status",
    "logs",
  ])("says it supports macOS only for %s", async (operation) => {
    const result = await run([operation], { supported: false });

    expect(result.stderr).toBe(
      "afktory: サービスのコマンドは、今のところ macOS だけに対応しています。\n",
    );
  });

  test("exits with 1", async () => {
    const result = await run(["status"], { supported: false });

    expect(result.code).toBe(1);
  });
});

describe("afktory service install", () => {
  test("installs and starts the service", async () => {
    const result = await run(["install"]);

    expect(result.stdout).toContain("サービスを入れました");
  });

  test("passes the flags to the definition", async () => {
    const result = await run([
      "install",
      "--database",
      "/Users/example/t/a.db",
      "--data-dir",
      "/Users/example/t/d",
      "--port",
      "23999",
    ]);

    expect(result.fake.memory.texts.get(UNIT)).toContain(
      "<key>PORT</key>\n    <string>23999</string>",
    );
  });

  test("refuses one of the two locations with exit code 2", async () => {
    const result = await run(["install", "--database", "/Users/example/a.db"]);

    expect(result.code).toBe(2);
  });

  test("goes on while a run is in progress with --now", async () => {
    const text = await installedText();
    const result = await run(["install", "--now", "--port", "23999"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
      server: {
        kind: "factory",
        running: true,
        inFlight: true,
        tag: undefined,
        commit: undefined,
      },
    });

    expect(result.fake.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("tells on the standard error that tokens were not copied", async () => {
    const fake = fakeHost({
      env: { PATH: "/Users/example/bin:/usr/bin:/bin", GH_TOKEN: "ghp_x" },
    });
    const result = await cli(
      ["service", "install"],
      {},
      { service: fake.host },
    );

    expect(result.stderr).toContain(
      "GH_TOKEN は、サービスの定義に写していません",
    );
  });
});

describe("afktory service status", () => {
  test("exits with 0 when the service runs", async () => {
    const text = await installedText();
    const result = await run(["status"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
    });

    expect(result.code).toBe(0);
  });

  test("prints the state on the standard output", async () => {
    const text = await installedText();
    const result = await run(["status"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
    });

    expect(result.stdout).toContain("動いています（pid 4242）");
  });

  test("exits with 1 when the service does not run", async () => {
    const text = await installedText();
    const result = await run(["status"], { texts: { [UNIT]: text } });

    expect(result.code).toBe(1);
  });

  test("still prints the state when the service does not run", async () => {
    const text = await installedText();
    const result = await run(["status"], { texts: { [UNIT]: text } });

    expect(result.stdout).toContain("止まっています");
  });

  test("writes no error line when the service does not run", async () => {
    const text = await installedText();
    const result = await run(["status"], { texts: { [UNIT]: text } });

    expect(result.stderr).toBe("");
  });

  test("prints the problems on the standard output", async () => {
    const text = await installedText();
    const result = await run(["status"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: false },
    });

    expect(result.stdout).toContain(
      "注意: 起動に失敗し続けているかもしれません",
    );
  });

  test("does not point at install for a job that launchd still holds", async () => {
    const result = await run(["status"], {
      launchd: { loaded: true, running: true },
    });

    expect(result.stderr).toBe("");
  });

  test("exits with 0 for a job that runs even though its plist is gone", async () => {
    const result = await run(["status"], {
      launchd: { loaded: true, running: true },
    });

    expect(result.code).toBe(0);
  });

  test("exits with 1 and points at install when nothing is installed", async () => {
    const result = await run(["status"]);

    expect(result.stderr).toContain("afktory service install");
  });

  test("exits with 1 when nothing is installed", async () => {
    const result = await run(["status"]);

    expect(result.code).toBe(1);
  });

  test("prints JSON with --json", async () => {
    const text = await installedText();
    const result = await run(["status", "--json"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
    });

    expect(JSON.parse(result.stdout)).toMatchObject({
      installed: true,
      running: true,
      pid: 4242,
      checkout: ROOT,
    });
  });

  test("exits with 1 with --json when the service does not run", async () => {
    const result = await run(["status", "--json"]);

    expect(result.code).toBe(1);
  });

  test("prints unknown values as null in JSON", async () => {
    const text = await installedText();
    const result = await run(["status", "--json"], {
      texts: { [UNIT]: text },
      fail: { print: { code: 1, stdout: "", stderr: "broken" } },
    });

    expect(JSON.parse(result.stdout)).toMatchObject({
      loaded: null,
      running: null,
    });
  });
});

describe("afktory service stop, start, restart and uninstall", () => {
  test("stops the service", async () => {
    const text = await installedText();
    const result = await run(["stop"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
    });

    expect(result.fake.launchd.calls).toEqual([
      `print ${TARGET}`,
      `disable ${TARGET}`,
      `bootout ${TARGET}`,
    ]);
  });

  test("refuses to stop while a run is in progress", async () => {
    const text = await installedText();
    const result = await run(["stop"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
      server: {
        kind: "factory",
        running: true,
        inFlight: true,
        tag: undefined,
        commit: undefined,
      },
    });

    expect(result.stderr).toContain("実行が進行中です。今止めると");
  });

  test("stops with --now while a run is in progress", async () => {
    const text = await installedText();
    const result = await run(["stop", "--now"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
      server: {
        kind: "factory",
        running: true,
        inFlight: true,
        tag: undefined,
        commit: undefined,
      },
    });

    expect(result.code).toBe(0);
  });

  test("starts the service", async () => {
    const text = await installedText();
    const result = await run(["start"], { texts: { [UNIT]: text } });

    expect(result.stdout).toContain("起動しました");
  });

  test("restarts the service", async () => {
    const text = await installedText();
    const result = await run(["restart"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
    });

    expect(result.fake.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("uninstalls the service", async () => {
    const text = await installedText();
    const result = await run(["uninstall"], {
      texts: { [UNIT]: text },
      launchd: { loaded: true, running: true },
    });

    expect(result.stdout).toContain("サービスを外しました");
  });
});

describe("afktory service logs", () => {
  test("prints the last 100 lines by default", async () => {
    const lines = Array.from({ length: 150 }, (_, index) => `line ${index}`);
    const result = await run(["logs"], {
      texts: { [LOG]: `${lines.join("\n")}\n` },
    });

    expect(result.stdout.split("\n").length).toBe(101);
  });

  test("prints the number of lines given with -n", async () => {
    const result = await run(["logs", "-n", "2"], {
      texts: { [LOG]: "a\nb\nc\n" },
    });

    expect(result.stdout).toBe("b\nc\n");
  });

  test("accepts --lines", async () => {
    const result = await run(["logs", "--lines=1"], {
      texts: { [LOG]: "a\nb\n" },
    });

    expect(result.stdout).toBe("b\n");
  });

  test.each(["0", "-3", "abc", "1.5", "99999999", "10001"])(
    "refuses --lines %s",
    async (value) => {
      const result = await run(["logs", `--lines=${value}`], {
        texts: { [LOG]: "a\n" },
      });

      expect(result.code).toBe(2);
    },
  );

  test("accepts the largest number of lines", async () => {
    const result = await run(["logs", "--lines=10000"], {
      texts: { [LOG]: "a\n" },
    });

    expect(result.code).toBe(0);
  });

  test("names the largest number of lines in the message", async () => {
    const result = await run(["logs", "--lines=10001"], {
      texts: { [LOG]: "a\n" },
    });

    expect(result.stderr).toContain("1 から 10000 の整数");
  });

  test("follows with -f", async () => {
    const result = await run(["logs", "-f"], { texts: { [LOG]: "a\n" } });

    expect(result.stdout).toBe("a\nfollowed\n");
  });

  test("fails when there is no log", async () => {
    const result = await run(["logs"]);

    expect(result.code).toBe(1);
  });
});

// 標準出力と標準エラーが端末のときの出力。色は切って、印と字下げを見る。
async function runInTerminal(
  argv: readonly string[],
  options: Parameters<typeof fakeHost>[0] = {},
) {
  const fake = fakeHost(options);
  const result = await cli(
    ["service", ...argv],
    {},
    {
      service: fake.host,
      outIsTty: true,
      errIsTty: true,
      columns: 80,
      env: { NO_COLOR: "1" },
    },
  );
  return { ...result, fake };
}

const RUNNING = { loaded: true, running: true } as const;

describe("afktory service in a terminal", () => {
  test("leaves a quiet line for each wait and a line for the result", async () => {
    const result = await runInTerminal(["restart"], {
      texts: { [UNIT]: await installedText() },
      launchd: RUNNING,
    });

    expect(result.stdout).toBe(
      [
        "  ✓ サービスを止めました",
        "  ✓ サーバーが答えました",
        "  ✓ 再起動しました（pid 4242）。",
        "",
      ].join("\n"),
    );
  });

  test("warns with a mark when the server does not answer", async () => {
    const result = await runInTerminal(["restart"], {
      texts: { [UNIT]: await installedText() },
      launchd: RUNNING,
      afterStart: { kind: "none" },
    });

    expect(result.stdout).toContain(
      "  ✗ サーバーは、時間内に答えませんでした\n  ! サービスを読み込みましたが、サーバーは、まだ答えていません。\n    afktory service logs で起動の状況を確認してください。\n",
    );
  });

  test("shortens the paths of an install under the home", async () => {
    const result = await runInTerminal(["install"]);

    expect(result.stdout).toContain(
      "    定義: ~/Library/LaunchAgents/afk-factory.server.plist\n",
    );
  });

  test("keeps the paths of an install whole in a pipe", async () => {
    const result = await run(["install"]);

    expect(result.stdout).toContain(`  定義: ${UNIT}\n`);
  });

  test("tells a service that runs in the first line of the status", async () => {
    const result = await runInTerminal(["status"], {
      texts: { [UNIT]: await installedText() },
      launchd: RUNNING,
    });

    expect(result.stdout.split("\n")[0]).toBe(
      "  ✓ 動いています  pid 4242 · http://127.0.0.1:23500",
    );
  });

  test("shows a service that the user stopped with a dash", async () => {
    const result = await runInTerminal(["status"], {
      texts: { [UNIT]: await installedText() },
      launchd: { loaded: false },
    });

    expect(result.stdout.split("\n")[0]).toBe("  - 止まっています");
  });

  test("shows a service that stopped by itself as a failure", async () => {
    const result = await runInTerminal(["status"], {
      texts: { [UNIT]: await installedText() },
      launchd: { loaded: true, running: false, lastExit: "1" },
    });

    expect(result.stdout.split("\n")[0]).toBe(
      "  ✗ 止まっています  読み込み済み",
    );
  });

  test("puts what to take care of right under the first line", async () => {
    const result = await runInTerminal(["status"], {
      texts: { [UNIT]: await installedText() },
      launchd: { loaded: true, running: false, lastExit: "1" },
    });

    expect(result.stdout.split("\n")[1]).toBe(
      "  ! 起動に失敗し続けているかもしれません。afktory service logs で理由を確認して",
    );
  });

  test("lists the places under the first line, shortened", async () => {
    const result = await runInTerminal(["status"], {
      texts: { [UNIT]: await installedText() },
      launchd: RUNNING,
    });

    expect(result.stdout).toContain(
      "    データベース       ~/.local/share/afk-factory/afk-factory.db\n",
    );
  });

  test("shows a service that is not installed with a dash", async () => {
    const result = await runInTerminal(["status"]);

    expect(result.stdout.split("\n")[0]).toBe("  - 入っていません");
  });

  test("still exits with 1 when the service does not run", async () => {
    const result = await runInTerminal(["status"], {
      texts: { [UNIT]: await installedText() },
      launchd: { loaded: false },
    });

    expect(result.code).toBe(1);
  });

  test("keeps the table of a status in a pipe", async () => {
    const result = await run(["status"], {
      texts: { [UNIT]: await installedText() },
      launchd: RUNNING,
    });

    expect(result.stdout.split("\n")[0]).toBe(
      "サービス           入っています",
    );
  });
});
