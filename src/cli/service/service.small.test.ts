import { describe, expect, test } from "bun:test";

import { CliError } from "@/cli/errors";
import type { InstallFlags } from "@/cli/service/definition";
import type { ServiceHost } from "@/cli/service/host";
import { createLaunchdBackend } from "@/cli/service/launchd";
import { rejection } from "@/cli/service/rejection.test-support";
import {
  installService,
  restartService,
  serviceStatus,
  showLogs,
  startService,
  statusLines,
  stopService,
  uninstallService,
} from "@/cli/service/service";
import {
  BUN,
  fakeHost,
  fakeSay,
  HOME,
  ROOT,
  TOOLS_DIR,
} from "@/cli/service/service.test-support";

const LABEL = "afktory.server";
const TARGET = `gui/501/${LABEL}`;
const UNIT = `${HOME}/Library/LaunchAgents/${LABEL}.plist`;
const LOG = `${HOME}/Library/Logs/afktory/server.log`;
const PATH = `${TOOLS_DIR}:/usr/bin:/bin`;
const NO_FLAGS: InstallFlags = {
  database: undefined,
  dataDir: undefined,
  port: undefined,
};
const RUN_IN_PROGRESS = {
  kind: "factory",
  running: true,
  inFlight: true,
  tag: undefined,
  commit: undefined,
} as const;
const IDLE = {
  kind: "factory",
  running: false,
  inFlight: false,
  tag: "v0.2.0",
  commit: "abcdef1234567",
} as const;

// インストール済みの plist の見本。`install` が書くものと同じ形で、環境変数を足せる。
function plist(environment: Readonly<Record<string, string>> = {}): string {
  const backend = createLaunchdBackend({
    run: async () => ({ code: 0, stdout: "", stderr: "" }),
    uid: 501,
    home: HOME,
  });
  return backend.render({
    programArguments: [BUN, "src/server/main.ts"],
    workingDirectory: ROOT,
    environment: { NODE_ENV: "production", PATH, ...environment },
  });
}

async function failureOf(run: Promise<unknown>): Promise<CliError> {
  try {
    await run;
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("expected a failure");
}

function install(
  options: Parameters<typeof fakeHost>[0] = {},
  install: {
    flags?: Partial<InstallFlags>;
    now?: boolean;
  } = {},
) {
  const fake = fakeHost(options);
  const said = fakeSay();
  const result = installService(
    { host: fake.host, say: said.say },
    { flags: { ...NO_FLAGS, ...install.flags }, now: install.now ?? false },
  );
  return { ...fake, ...said, result };
}

describe("installService on a fresh machine", () => {
  test("writes the plist with the mode 0600", async () => {
    const run = install();
    await run.result;

    expect(run.memory.modes.get(UNIT)).toBe(0o600);
  });

  test("writes the bun and the checkout into the plist", async () => {
    const run = install();
    await run.result;

    expect(run.memory.texts.get(UNIT)).toContain(`<string>${BUN}</string>`);
  });

  test("writes production mode and the captured PATH", async () => {
    const run = install();
    await run.result;

    expect(run.memory.texts.get(UNIT)).toContain(`<string>${PATH}</string>`);
  });

  test("creates the log folder with the mode 0700", async () => {
    const run = install();
    await run.result;

    expect(run.memory.log).toContain(`mkdir ${HOME}/Library/Logs/afktory 700`);
  });

  test("checks, enables, bootstraps and checks again, in this order", async () => {
    const run = install();
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("says that the service started, with the pid", async () => {
    const run = install();
    await run.result;

    expect(run.out).toContain("起動しました（pid 4242）。");
  });

  test("prints the places that the service will use", async () => {
    const run = install();
    await run.result;

    expect(run.out.join("\n")).toContain(
      `${HOME}/.local/share/afktory/afktory.db`,
    );
  });

  test("prints the places given by the flags", async () => {
    const run = install(
      {},
      {
        flags: {
          database: "/Users/example/t/a.db",
          dataDir: "/Users/example/t/d",
          port: "23999",
        },
      },
    );
    await run.result;

    expect(run.out.join("\n")).toContain("/Users/example/t/d");
  });

  test("writes the flags into the plist", async () => {
    const run = install(
      {},
      {
        flags: {
          database: "/Users/example/t/a.db",
          dataDir: "/Users/example/t/d",
          port: "23999",
        },
      },
    );
    await run.result;

    expect(run.memory.texts.get(UNIT)).toContain(
      "<key>DATABASE_PATH</key>\n    <string>/Users/example/t/a.db</string>",
    );
  });

  test("advises to install again when tools move", async () => {
    const run = install();
    await run.result;

    expect(run.notes.join("\n")).toContain("afktory service install");
  });

  test("never writes a token, and says it did not", async () => {
    const run = install({
      env: {
        PATH,
        GH_TOKEN: "ghp_secretvalue",
        ANTHROPIC_API_KEY: "sk-secretvalue",
      },
    });
    await run.result;

    expect(run.memory.texts.get(UNIT)).not.toContain("secretvalue");
  });

  test("names the tokens it did not copy", async () => {
    const run = install({
      env: { PATH, GH_TOKEN: "ghp_secretvalue" },
    });
    await run.result;

    expect(run.notes.join("\n")).toContain(
      "GH_TOKEN は、サービスの定義に写していません",
    );
  });

  test("names a relative variable it did not copy", async () => {
    const run = install({ env: { PATH, GH_CONFIG_DIR: "gh" } });
    await run.result;

    expect(run.notes.join("\n")).toContain("GH_CONFIG_DIR は絶対パスでない");
  });

  test("warns about an optional tool that is missing, and still installs", async () => {
    const run = install({ missingTools: ["betterleaks"] });
    await run.result;

    expect(run.notes.join("\n")).toContain("betterleaks が PATH にありません");
  });
});

describe("installService refuses before it writes anything", () => {
  async function refusal(
    options: Parameters<typeof fakeHost>[0],
    flags: Partial<InstallFlags> = {},
  ) {
    const run = install(options, { flags });
    const error = await failureOf(run.result);
    return { error, run };
  }

  test("refuses when claude is missing", async () => {
    const { error } = await refusal({ missingTools: ["claude"] });

    expect(error.message).toBe("claude が PATH に見つかりません。");
  });

  test("names every required tool that is missing", async () => {
    const { error } = await refusal({ missingTools: ["gh", "git"] });

    expect(error.message).toContain("gh、git");
  });

  test("writes nothing when a tool is missing", async () => {
    const { run } = await refusal({ missingTools: ["gh"] });

    expect(run.memory.log).toEqual([]);
  });

  test("calls launchctl in no way when a tool is missing", async () => {
    const { run } = await refusal({ missingTools: ["gh"] });

    expect(run.launchd.calls).toEqual([]);
  });

  test("refuses when agents cannot see claude", async () => {
    const { error } = await refusal({
      env: { PATH: `/x/mise/installs/claude/1/bin:${TOOLS_DIR}` },
      missingTools: ["claude"],
      extraExecutables: ["/x/mise/installs/claude/1/bin/claude"],
    });

    expect(error.message).toBe(
      "claude が、エージェントの PATH では見つかりません。",
    );
  });

  test("refuses when bun cannot be found", async () => {
    const { error } = await refusal({ bun: undefined });

    expect(error.message).toContain("Bun を見つけられませんでした");
  });

  test("refuses when bun is not executable", async () => {
    const { error } = await refusal({ bunExecutable: false });

    expect(error.message).toContain("Bun を実行できません");
  });

  test("refuses when the server entry is missing", async () => {
    const { error } = await refusal({ entryExists: false });

    expect(error.message).toContain("サーバーの入口がありません");
  });

  test("refuses --database without --data-dir with exit code 2", async () => {
    const { error } = await refusal({}, { database: "/Users/example/a.db" });

    expect(error.exitCode).toBe(2);
  });

  test("refuses a relative --data-dir", async () => {
    const { error } = await refusal(
      {},
      { database: "/Users/example/a.db", dataDir: "d" },
    );

    expect(error.message).toContain("--data-dir は絶対パス");
  });

  test("refuses when the PATH is empty", async () => {
    const { error } = await refusal({ env: { PATH: "" } });

    expect(error.message).toBe("PATH が空です。");
  });

  test("refuses a path that XML cannot carry", async () => {
    const { error } = await refusal({
      bun: "/Users/example/b\u0001/bun",
      bunExecutable: true,
    });

    expect(error.message).toContain("書けない文字");
  });

  test("says that macOS is the only platform for now", async () => {
    const { error } = await refusal({ supported: false });

    expect(error.message).toBe(
      "サービスのコマンドは、今のところ macOS だけに対応しています。",
    );
  });

  test("exits with 1 on an unsupported platform", async () => {
    const { error } = await refusal({ supported: false });

    expect(error.exitCode).toBe(1);
  });
});

describe("installService and the port", () => {
  test("refuses when something else holds the port and the service is not loaded", async () => {
    const run = install({ portHeld: true });
    const error = await failureOf(run.result);

    expect(error.message).toBe(
      "ポート 23500 を、ほかのプロセスが使っています。",
    );
  });

  test("writes nothing when the port is held", async () => {
    const run = install({ portHeld: true });
    await failureOf(run.result);

    expect(run.memory.log).toEqual([]);
  });

  test("refuses when the service is loaded but not running and the port is held", async () => {
    const run = install({
      portHeld: true,
      launchd: { loaded: true, running: false },
      texts: { [UNIT]: plist({ LANG: "C" }) },
    });
    const error = await failureOf(run.result);

    expect(error.message).toContain("ポート 23500");
  });

  test("goes on when the service itself runs on the port", async () => {
    const run = install({
      portHeld: true,
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: IDLE,
    });
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("refuses when the service runs on another port and the new port is held", async () => {
    const run = install(
      {
        portHeld: true,
        launchd: { loaded: true, running: true },
        texts: { [UNIT]: plist() },
      },
      { flags: { port: "23999" } },
    );
    const error = await failureOf(run.result);

    expect(error.message).toContain("ポート 23999");
  });

  test("checks the port of the new definition", async () => {
    const run = install({}, { flags: { port: "23999" } });
    await run.result;

    expect(run.holds).toEqual([23999]);
  });
});

describe("installService when it is already installed", () => {
  test("says that nothing changed when the plist is the same and loaded", async () => {
    const first = install();
    await first.result;
    const second = fakeHost({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
    });
    const said = fakeSay();

    await installService(
      { host: second.host, say: said.say },
      { flags: NO_FLAGS, now: false },
    );

    expect(said.out).toEqual([
      "変更はありません。サービスは、すでに入っています。",
    ]);
  });

  test("does not call launchctl except print when nothing changed", async () => {
    const first = install();
    await first.result;
    const second = fakeHost({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
    });

    await installService(
      { host: second.host, say: fakeSay().say },
      { flags: NO_FLAGS, now: false },
    );

    expect(second.launchd.calls).toEqual([`print ${TARGET}`]);
  });

  test("does not rewrite the plist when nothing changed", async () => {
    const first = install();
    await first.result;
    const second = fakeHost({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
    });

    await installService(
      { host: second.host, say: fakeSay().say },
      { flags: NO_FLAGS, now: false },
    );

    expect(second.memory.log).toEqual([]);
  });

  test("starts the service when the plist is the same but not loaded", async () => {
    const first = install();
    await first.result;
    const second = fakeHost({
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
    });

    await installService(
      { host: second.host, say: fakeSay().say },
      { flags: NO_FLAGS, now: false },
    );

    expect(second.launchd.calls).toEqual([
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("goes on to the start when it is interrupted while the former service stops", async () => {
    const run = install({
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: IDLE,
      portHeld: true,
      launchd: { loaded: true, running: true, signalOnUnload: true },
    });
    await run.result;

    expect([
      run.notes.includes(
        "中断の合図を受けました。サービスを起こすまで、続けます。",
      ),
      run.launchd.state.running,
    ]).toEqual([true, true]);
  });

  test("reloads when the plist changed: bootout, enable, bootstrap", async () => {
    const run = install({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: IDLE,
      portHeld: true,
    });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `bootout ${TARGET}`,
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("says that the service was installed again", async () => {
    const run = install({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: IDLE,
      portHeld: true,
    });
    await run.result;

    expect(run.out).toContain("サービスを入れ直しました");
  });

  test("refuses to reload while a run is in progress", async () => {
    const run = install({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: RUN_IN_PROGRESS,
      portHeld: true,
    });
    const error = await failureOf(run.result);

    expect(error.message).toBe(
      "実行が進行中です。今入れ直すと、進行中の実行は一時停止になります。",
    );
  });

  test("tells how to go on when a run is in progress", async () => {
    const run = install({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: RUN_IN_PROGRESS,
      portHeld: true,
    });
    const error = await failureOf(run.result);

    expect(error.hint).toContain("--now");
  });

  test("leaves the plist alone when it refuses to reload", async () => {
    const run = install({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: RUN_IN_PROGRESS,
      portHeld: true,
    });
    await failureOf(run.result);

    expect(run.memory.log).toEqual([]);
  });

  test("reloads while a run is in progress with --now", async () => {
    const run = install(
      {
        launchd: { loaded: true, running: true },
        texts: { [UNIT]: plist({ LANG: "C" }) },
        server: RUN_IN_PROGRESS,
        portHeld: true,
      },
      { now: true },
    );
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("does not wait for the server when --now is given", async () => {
    const run = install(
      {
        launchd: { loaded: true, running: true },
        texts: { [UNIT]: plist({ LANG: "C" }) },
        server: { kind: "unknown", reason: "timeout" },
        portHeld: true,
      },
      { now: true },
    );
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("reloads when the server cannot be reached", async () => {
    const run = install({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      server: { kind: "none" },
      portHeld: true,
    });
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("guards the default port when the old plist is gone", async () => {
    const run = install({
      launchd: { loaded: true, running: true },
      server: RUN_IN_PROGRESS,
    });
    const error = await failureOf(run.result);

    expect(error.message).toContain("実行が進行中です");
  });

  test("guards the port of the old definition, not the new one", async () => {
    const run = install(
      {
        launchd: { loaded: true, running: true },
        texts: { [UNIT]: plist({ PORT: "23777" }) },
        serverPort: 23777,
        server: RUN_IN_PROGRESS,
      },
      { flags: { port: "23999" } },
    );
    const error = await failureOf(run.result);

    expect(error.message).toContain("実行が進行中です");
  });

  test("treats a port that another process holds as taken, even when the service is stopped", async () => {
    const run = install({
      launchd: { loaded: true, running: false },
      texts: { [UNIT]: plist({ LANG: "C" }) },
      portHeld: true,
    });
    const error = await failureOf(run.result);

    expect(error.message).toContain("ポート 23500 を、ほかのプロセス");
  });

  test("is not stopped by a plist that it cannot read", async () => {
    const run = install({ texts: { [UNIT]: "not a plist" } });
    await run.result;

    expect(run.memory.texts.get(UNIT)).toContain("afktory.server");
  });

  test("moves a large log aside before it starts the service", async () => {
    const run = install({
      sizes: { [LOG]: 11 * 1024 * 1024 },
      texts: { [LOG]: "x" },
    });
    await run.result;

    expect(run.memory.log).toContain(`rename ${LOG} ${LOG}.1`);
  });

  test("leaves a small log in place", async () => {
    const run = install({ sizes: { [LOG]: 1024 }, texts: { [LOG]: "x" } });
    await run.result;

    expect(run.memory.log.some((entry) => entry.startsWith("rename"))).toBe(
      false,
    );
  });

  test("leaves a log of exactly 10 MB in place", async () => {
    const run = install({
      sizes: { [LOG]: 10 * 1024 * 1024 },
      texts: { [LOG]: "x" },
    });
    await run.result;

    expect(run.memory.log.some((entry) => entry.startsWith("rename"))).toBe(
      false,
    );
  });

  test("says that it moved the log", async () => {
    const run = install({
      sizes: { [LOG]: 11 * 1024 * 1024 },
      texts: { [LOG]: "x" },
    });
    await run.result;

    expect(run.out.join("\n")).toContain("server.log.1 に移しました");
  });

  test("writes nothing when launchd does not answer", async () => {
    const run = install({
      fail: { print: { code: 1, stdout: "", stderr: "x" } },
    });
    await failureOf(run.result);

    expect(run.memory.log).toEqual([]);
  });
});

describe("installService and the places of the installed definition", () => {
  const PLACES = {
    DATABASE_PATH: "/Users/example/t/a.db",
    AFKTORY_DATA_DIR: "/Users/example/t/d",
    PORT: "23999",
  };
  const KEPT = "指定のない場所とポートは、入っている定義の値のままにします。";

  // 場所とポートを変えて入れたサービスに、もう一度 `install` した後の、定義の環境変数を読む。
  async function environmentAfter(
    installed: Readonly<Record<string, string>>,
    flags: Partial<InstallFlags> = {},
  ) {
    const run = install({ texts: { [UNIT]: plist(installed) } }, { flags });
    await run.result;
    const text = run.memory.texts.get(UNIT) ?? "";
    return run.host.backend?.describe(text)?.environment;
  }

  test("keeps them without flags", async () => {
    expect(await environmentAfter(PLACES)).toMatchObject(PLACES);
  });

  test("keeps the places when only the port is given", async () => {
    expect(await environmentAfter(PLACES, { port: "24000" })).toMatchObject({
      ...PLACES,
      PORT: "24000",
    });
  });

  test("keeps the port when only the places are given", async () => {
    const flags = {
      database: "/Users/example/u/a.db",
      dataDir: "/Users/example/u/d",
    };

    expect(await environmentAfter(PLACES, flags)).toMatchObject({
      DATABASE_PATH: flags.database,
      AFKTORY_DATA_DIR: flags.dataDir,
      PORT: PLACES.PORT,
    });
  });

  test("keeps the data home that this shell does not have", async () => {
    expect(
      await environmentAfter({ LANG: "C", XDG_DATA_HOME: "/Users/example/x" }),
    ).toEqual({
      NODE_ENV: "production",
      PATH,
      XDG_DATA_HOME: "/Users/example/x",
    });
  });

  test("does not take the data home that only this shell has", async () => {
    const run = install({
      env: { PATH, XDG_DATA_HOME: "/Users/example/x" },
      texts: { [UNIT]: plist({ LANG: "C" }) },
    });
    await run.result;

    expect(run.memory.texts.get(UNIT)).not.toContain("XDG_DATA_HOME");
  });

  test("keeps the places of a relative path when it moves to another checkout", async () => {
    const text = plist({
      DATABASE_PATH: "data/a.db",
      AFKTORY_DATA_DIR: "data",
    }).replaceAll(
      `<string>${ROOT}</string>`,
      "<string>/Users/example/old</string>",
    );
    const run = install({ texts: { [UNIT]: text } });
    await run.result;

    expect(run.memory.texts.get(UNIT)).toContain(
      "<string>/Users/example/old/data/a.db</string>",
    );
  });

  test("still says that the places of this shell were not copied", async () => {
    const run = install({
      env: { PATH, DATABASE_PATH: "/Users/example/shell/a.db" },
      texts: { [UNIT]: plist(PLACES) },
    });
    await run.result;

    expect(run.notes).toContain(
      "DATABASE_PATH は、写していません。使うときは、--database を付けてください。",
    );
  });

  test("writes no place when the installed ones are the usual ones", async () => {
    expect(await environmentAfter({ LANG: "C" })).toEqual({
      NODE_ENV: "production",
      PATH,
    });
  });

  test("says that it keeps them", async () => {
    const run = install({ texts: { [UNIT]: plist(PLACES) } });
    await run.result;

    expect(run.out).toContain(KEPT);
  });

  test("does not say so when everything is given", async () => {
    const run = install(
      { texts: { [UNIT]: plist(PLACES) } },
      {
        flags: {
          database: "/Users/example/u/a.db",
          dataDir: "/Users/example/u/d",
          port: "24000",
        },
      },
    );
    await run.result;

    expect(run.out).not.toContain(KEPT);
  });

  test("changes nothing when it is installed again without the flags", async () => {
    const first = install(
      {},
      {
        flags: {
          database: PLACES.DATABASE_PATH,
          dataDir: PLACES.AFKTORY_DATA_DIR,
          port: PLACES.PORT,
        },
      },
    );
    await first.result;
    const second = install({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
    });
    await second.result;

    expect(second.out).toEqual([
      "変更はありません。サービスは、すでに入っています。",
    ]);
  });
});

describe("uninstallService", () => {
  function uninstall(
    options: Parameters<typeof fakeHost>[0] = {},
    now = false,
  ) {
    const fake = fakeHost(options);
    const said = fakeSay();
    const result = uninstallService(
      { host: fake.host, say: said.say },
      { now },
    );
    return { ...fake, ...said, result };
  }

  test("says that nothing is installed", async () => {
    const run = uninstall();
    await run.result;

    expect(run.out).toEqual(["サービスは、入っていません。"]);
  });

  test("boots out and deletes the plist", async () => {
    const run = uninstall({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist() },
      server: IDLE,
    });
    await run.result;

    expect(run.launchd.calls).toEqual([`print ${TARGET}`, `bootout ${TARGET}`]);
  });

  test("deletes the plist and only the plist", async () => {
    const run = uninstall({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist(), [LOG]: "log" },
      server: IDLE,
    });
    await run.result;

    expect(run.memory.log).toEqual([`remove ${UNIT}`]);
  });

  test("says that the log and the data stay", async () => {
    const run = uninstall({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist() },
      server: IDLE,
    });
    await run.result;

    expect(run.out[0]).toBe(
      "サービスを外しました。ログとデータは、残しています。",
    );
  });

  test("only deletes the plist when the service is not loaded", async () => {
    const run = uninstall({ texts: { [UNIT]: plist() } });
    await run.result;

    expect(run.launchd.calls).toEqual([`print ${TARGET}`]);
  });

  test("boots out a loaded service whose plist is gone", async () => {
    const run = uninstall({
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("asks the default port when the plist is gone", async () => {
    const run = uninstall({
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(run.probes).toEqual([23500]);
  });

  test("refuses while a run is in progress", async () => {
    const run = uninstall({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist() },
      server: RUN_IN_PROGRESS,
    });
    const error = await failureOf(run.result);

    expect(error.message).toBe(
      "実行が進行中です。今外すと、進行中の実行は一時停止になります。",
    );
  });

  test("does nothing when it refuses", async () => {
    const run = uninstall({
      launchd: { loaded: true, running: true },
      texts: { [UNIT]: plist() },
      server: RUN_IN_PROGRESS,
    });
    await failureOf(run.result);

    expect(run.launchd.calls).toEqual([`print ${TARGET}`]);
  });

  test("goes on while a run is in progress with --now", async () => {
    const run = uninstall(
      {
        launchd: { loaded: true, running: true },
        texts: { [UNIT]: plist() },
        server: RUN_IN_PROGRESS,
      },
      true,
    );
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });
});

describe("startService", () => {
  function start(options: Parameters<typeof fakeHost>[0] = {}) {
    const fake = fakeHost(options);
    const said = fakeSay();
    const result = startService({ host: fake.host, say: said.say });
    return { ...fake, ...said, result };
  }

  test("fails when the service is not installed", async () => {
    const run = start();
    const error = await failureOf(run.result);

    expect(error.message).toBe("サービスは、入っていません。");
  });

  test("points at install when the service is not installed", async () => {
    const run = start();
    const error = await failureOf(run.result);

    expect(error.hint).toContain("afktory service install");
  });

  test("enables and bootstraps a service that is not loaded", async () => {
    const run = start({ texts: { [UNIT]: plist() } });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("kickstarts a service that is loaded but not running", async () => {
    const run = start({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: false },
    });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `kickstart ${TARGET}`,
      `print ${TARGET}`,
    ]);
  });

  test("does nothing to a service that is already running", async () => {
    const run = start({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
    });
    await run.result;

    expect(run.out).toEqual(["すでに動いています（pid 4242）。"]);
  });

  test("says that it runs even when launchd does not tell the pid", async () => {
    const run = start({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true, pid: 0 },
    });
    await run.result;

    expect(run.out).toEqual(["すでに動いています。"]);
  });

  test("refuses when something else holds the port", async () => {
    const run = start({ texts: { [UNIT]: plist() }, portHeld: true });
    const error = await failureOf(run.result);

    expect(error.hint).toContain("bun start");
  });

  test("checks the port written in the plist", async () => {
    const run = start({ texts: { [UNIT]: plist({ PORT: "23777" }) } });
    await run.result;

    expect(run.holds).toEqual([23777]);
  });

  test("moves a large log aside first", async () => {
    const run = start({
      texts: { [UNIT]: plist(), [LOG]: "x" },
      sizes: { [LOG]: 20 * 1024 * 1024 },
    });
    await run.result;

    expect(run.memory.log).toEqual([
      "mkdir /Users/example/Library/Logs/afktory 700",
      `rename ${LOG} ${LOG}.1`,
    ]);
  });

  test("says that it started even when launchd does not tell", async () => {
    const run = start({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: false, pid: 0 },
    });
    await run.result;

    expect(run.out.at(-1)).toBe(
      "起動しました。動き始めたかは、afktory service status で確認してください。",
    );
  });
});

describe("a plist that cannot be read", () => {
  test.each([
    [
      "start",
      (host: ServiceHost) => startService({ host, say: fakeSay().say }),
    ],
    [
      "restart",
      (host: ServiceHost) =>
        restartService({ host, say: fakeSay().say }, { now: false }),
    ],
  ])("stops %s and says to install again", async (_case, run) => {
    const { host } = fakeHost({ texts: { [UNIT]: "not a plist" } });
    const error = await failureOf(run(host));

    expect(error.message).toContain("インストール済みの定義を読めません");
  });

  test("says that the places have to be given again", async () => {
    const { host } = fakeHost({ texts: { [UNIT]: "not a plist" } });
    const error = await failureOf(startService({ host, say: fakeSay().say }));

    expect(error.hint).toContain(
      "--database、--data-dir、--port を変えて入れていたら、同じ値を付けてください。",
    );
  });
});

describe("a launchd that does not answer after the start", () => {
  test("says that it started and points at status", async () => {
    const run = install({ launchd: { breakPrintAfterStart: true } });
    await run.result;

    expect(run.out.at(-1)).toBe(
      "起動しました。状態は afktory service status で確認してください。",
    );
  });
});

describe("stopService", () => {
  function stop(options: Parameters<typeof fakeHost>[0] = {}, now = false) {
    const fake = fakeHost(options);
    const said = fakeSay();
    const result = stopService({ host: fake.host, say: said.say }, { now });
    return { ...fake, ...said, result };
  }

  test("fails when the service is not installed", async () => {
    const run = stop();
    const error = await failureOf(run.result);

    expect(error.message).toBe("サービスは、入っていません。");
  });

  test("disables and boots out", async () => {
    const run = stop({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `disable ${TARGET}`,
      `bootout ${TARGET}`,
    ]);
  });

  test("says that it stays stopped across logins", async () => {
    const run = stop({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(run.out[0]).toContain("ログインしても止まったまま");
  });

  test("refuses while a run is in progress", async () => {
    const run = stop({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: RUN_IN_PROGRESS,
    });
    const error = await failureOf(run.result);

    expect(error.message).toBe(
      "実行が進行中です。今止めると、進行中の実行は一時停止になります。",
    );
  });

  test("mentions that the run resumes by itself", async () => {
    const run = stop({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: RUN_IN_PROGRESS,
    });
    const error = await failureOf(run.result);

    expect(error.hint).toContain("自動で再開します");
  });

  test("stops while a run is in progress with --now", async () => {
    const run = stop(
      {
        texts: { [UNIT]: plist() },
        launchd: { loaded: true, running: true },
        server: RUN_IN_PROGRESS,
      },
      true,
    );
    await run.result;

    expect(run.launchd.calls).toContain(`disable ${TARGET}`);
  });

  test("does not ask the server when the service is not running", async () => {
    const run = stop({ texts: { [UNIT]: plist() } });
    await run.result;

    expect(run.probes).toEqual([]);
  });

  test("still disables a service that is not loaded", async () => {
    const run = stop({ texts: { [UNIT]: plist() } });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `disable ${TARGET}`,
      `bootout ${TARGET}`,
    ]);
  });
});

describe("restartService", () => {
  function restart(options: Parameters<typeof fakeHost>[0] = {}, now = false) {
    const fake = fakeHost(options);
    const said = fakeSay();
    const result = restartService({ host: fake.host, say: said.say }, { now });
    return { ...fake, ...said, result };
  }

  test("fails when the service is not installed", async () => {
    const run = restart();
    const error = await failureOf(run.result);

    expect(error.message).toBe("サービスは、入っていません。");
  });

  test("boots the service out and in again, without kickstart -k", async () => {
    const run = restart({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `bootout ${TARGET}`,
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("goes on to the start when it is interrupted while the service stops", async () => {
    const run = restart({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true, signalOnUnload: true },
      server: IDLE,
    });
    await run.result;

    expect([run.notes, run.launchd.state.running]).toEqual([
      ["中断の合図を受けました。サービスを起こすまで、続けます。"],
      true,
    ]);
  });

  test("leaves no handler of signals behind", async () => {
    const before = process.listenerCount("SIGINT");
    const run = restart({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(process.listenerCount("SIGINT")).toBe(before);
  });

  test("shows the stop and the wait for the answer as steps", async () => {
    const run = restart({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(run.steps).toEqual([
      {
        doing: "サービスを止めています",
        ended: "done",
        text: "サービスを止めました",
      },
      {
        doing: "サーバーが答えるのを待っています",
        ended: "done",
        text: "サーバーが答えました",
      },
    ]);
  });

  test("does not check the port of a service that runs", async () => {
    const run = restart({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
      portHeld: true,
    });
    await run.result;

    expect(run.holds).toEqual([]);
  });

  test("refuses while a run is in progress", async () => {
    const run = restart({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: RUN_IN_PROGRESS,
    });
    const error = await failureOf(run.result);

    expect(error.message).toBe(
      "実行が進行中です。今再起動すると、進行中の実行は一時停止になります。",
    );
  });

  test("restarts while a run is in progress with --now", async () => {
    const run = restart(
      {
        texts: { [UNIT]: plist() },
        launchd: { loaded: true, running: true },
        server: RUN_IN_PROGRESS,
      },
      true,
    );
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("starts a service that is not loaded", async () => {
    const run = restart({ texts: { [UNIT]: plist() } });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("refuses to start when something else holds the port", async () => {
    const run = restart({ texts: { [UNIT]: plist() }, portHeld: true });
    const error = await failureOf(run.result);

    expect(error.message).toContain("ポート 23500");
  });

  test("moves a large log aside before it restarts", async () => {
    const run = restart({
      texts: { [UNIT]: plist(), [LOG]: "x" },
      sizes: { [LOG]: 20 * 1024 * 1024 },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });
    await run.result;

    expect(run.memory.log).toEqual([
      "mkdir /Users/example/Library/Logs/afktory 700",
      `rename ${LOG} ${LOG}.1`,
    ]);
  });
});

describe("serviceStatus", () => {
  test("says that nothing is installed", async () => {
    const { host } = fakeHost();

    expect((await serviceStatus(host)).installed).toBe(false);
  });

  test("reports a running service with its pid and the version of the server", async () => {
    const { host } = fakeHost({
      texts: { [UNIT]: plist({ PORT: "23777" }) },
      launchd: { loaded: true, running: true },
      serverPort: 23777,
      server: IDLE,
    });

    expect(await serviceStatus(host)).toEqual({
      installed: true,
      loaded: true,
      running: true,
      pid: 4242,
      runs: 1,
      lastExit: "(never exited)",
      checkout: ROOT,
      bun: BUN,
      locations: {
        database: `${HOME}/.local/share/afktory/afktory.db`,
        dataDir: `${HOME}/.local/share/afktory`,
        login: `${HOME}/.local/share/afktory/claude`,
        port: 23777,
      },
      server: { tag: "v0.2.0", commit: "abcdef1234567" },
      update: null,
      definition: UNIT,
      log: LOG,
      updateLog: `${HOME}/Library/Logs/afktory/update.log`,
      problems: [],
    });
  });

  test("does not take the version of another server for its own", async () => {
    const fake = fakeHost({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: false },
      server: IDLE,
    });

    expect((await serviceStatus(fake.host)).server).toBeNull();
  });

  test("leaves the version unknown when the server does not answer", async () => {
    const { host } = fakeHost({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
    });

    expect((await serviceStatus(host)).server).toBeNull();
  });

  test("keeps a version without a tag", async () => {
    const { host } = fakeHost({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: {
        kind: "factory",
        running: false,
        inFlight: false,
        tag: undefined,
        commit: undefined,
      },
    });

    expect((await serviceStatus(host)).server).toEqual({
      tag: null,
      commit: null,
    });
  });

  test("answers unknown when launchd does not answer", async () => {
    const { host } = fakeHost({
      texts: { [UNIT]: plist() },
      fail: { print: { code: 1, stdout: "", stderr: "broken" } },
    });

    expect(await serviceStatus(host)).toMatchObject({
      installed: true,
      loaded: null,
      running: null,
      pid: null,
    });
  });

  test("reports an installed service that is not loaded", async () => {
    const { host } = fakeHost({ texts: { [UNIT]: plist() } });

    expect(await serviceStatus(host)).toMatchObject({
      installed: true,
      loaded: false,
      running: false,
      pid: null,
      lastExit: null,
    });
  });

  test("answers unknown for the fields of a plist it cannot read", async () => {
    const { host } = fakeHost({ texts: { [UNIT]: "not a plist" } });

    expect(await serviceStatus(host)).toMatchObject({
      installed: true,
      checkout: null,
      bun: null,
      locations: null,
    });
  });

  test("answers null for a pid and a last exit that launchd does not tell", async () => {
    const { host } = fakeHost({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true, pid: 0, lastExit: "" },
    });

    expect(await serviceStatus(host)).toMatchObject({
      running: true,
      pid: null,
      lastExit: null,
    });
  });

  test("fails on an unsupported platform", async () => {
    const { host } = fakeHost({ supported: false });

    expect(await rejection(serviceStatus(host))).toBeInstanceOf(CliError);
  });
});

describe("statusLines", () => {
  async function lines(options: Parameters<typeof fakeHost>[0]) {
    return statusLines(await serviceStatus(fakeHost(options).host)).join("\n");
  }

  test("shows a running service", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });

    expect(text).toContain("動いています（pid 4242）");
  });

  test("shows the version of the server as the tag and the short commit", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: IDLE,
    });

    expect(text).toContain("v0.2.0 (abcdef1)");
  });

  test("shows the commit alone when there is no tag", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: {
        kind: "factory",
        running: false,
        inFlight: false,
        tag: undefined,
        commit: "abcdef1234567",
      },
    });

    expect(text).toContain("abcdef1");
  });

  test("shows the tag alone when there is no commit", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: {
        kind: "factory",
        running: false,
        inFlight: false,
        tag: "v0.2.0",
        commit: undefined,
      },
    });

    expect(text).toContain("v0.2.0");
  });

  test("shows unknown when the server tells neither", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
      server: {
        kind: "factory",
        running: false,
        inFlight: false,
        tag: undefined,
        commit: undefined,
      },
    });

    expect(text).toContain("サーバーのバージョン");
  });

  test("shows the last exit of a stopped service", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: false, lastExit: "78" },
    });

    expect(text).toContain("終了コード 78");
  });

  test("shows a service that never exited", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: false },
    });

    expect(text).toContain("まだ終了していません");
  });

  test("shows an unfamiliar last exit as launchd wrote it", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: false, lastExit: "signal 9" },
    });

    expect(text).toContain("signal 9");
  });

  test("shows unknown for the last exit of a service that is not loaded", async () => {
    const text = await lines({ texts: { [UNIT]: plist() } });

    expect(text).toMatch(/最後の終了\s+不明/);
  });

  test("shows unknown when launchd does not answer", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      fail: { print: { code: 1, stdout: "", stderr: "broken" } },
    });

    expect(text).toMatch(/状態\s+不明/);
  });

  test("shows a loaded service that does not run", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: false },
    });

    expect(text).toContain("止まっています（読み込み済み）");
  });

  test("shows a running service without a pid", async () => {
    const fake = fakeHost({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
    });
    const report = await serviceStatus(fake.host);

    expect(statusLines({ ...report, pid: null }).join("\n")).toMatch(
      /状態\s+動いています$/m,
    );
  });

  test("shows the paths of the checkout, bun and log", async () => {
    const text = await lines({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
    });

    expect([ROOT, BUN, LOG].every((path) => text.includes(path))).toBe(true);
  });

  test("shows only the log when nothing is installed", async () => {
    const text = await lines({});

    expect(text).toBe(`サービス  入っていません\nログ      ${LOG}`);
  });

  test("shows unknown for the fields of a plist it cannot read", async () => {
    const text = await lines({ texts: { [UNIT]: "not a plist" } });

    expect(text).toMatch(/チェックアウト\s+不明/);
  });

  test("takes control characters out of what it read from the plist", async () => {
    const fake = fakeHost({
      texts: { [UNIT]: plist() },
      launchd: { loaded: true, running: true },
    });
    const report = await serviceStatus(fake.host);

    expect(
      statusLines({ ...report, checkout: "/a\u001b[31mb" }).join("\n"),
    ).toContain("/a[31mb");
  });
});

describe("showLogs", () => {
  function logs(
    options: Parameters<typeof fakeHost>[0],
    lines = 100,
    follow = false,
  ) {
    const fake = fakeHost(options);
    const said = fakeSay();
    const result = showLogs(
      { host: fake.host, say: said.say },
      { lines, follow },
    );
    return { ...fake, ...said, result };
  }

  test("prints the end of the log", async () => {
    const run = logs({ texts: { [LOG]: "a\nb\nc\n" } }, 2);
    await run.result;

    expect(run.out.join("")).toBe("b\nc\n");
  });

  test("keeps the time on each line when the lines cut a record in half", async () => {
    const text = [
      "2026-12-24 15:04:05.123 Failed: Error: boom",
      "2026-12-24 15:04:05.123       at a.ts:1:1",
      "2026-12-24 15:04:05.123       at b.ts:2:2",
      "2026-12-24 15:04:06.000 Next",
      "",
    ];
    const run = logs({ texts: { [LOG]: text.join("\n") } }, 2);
    await run.result;

    expect(run.out.join("")).toBe(text.slice(2).join("\n"));
  });

  test("fails when there is no log yet", async () => {
    const run = logs({});
    const error = await failureOf(run.result);

    expect(error.message).toContain("ログがまだありません");
  });

  test("takes control characters out of the log", async () => {
    const run = logs({ texts: { [LOG]: "red \u001b[31mtext\n" } });
    await run.result;

    expect(run.out.join("")).toBe("red [31mtext\n");
  });

  test("does not follow unless asked to", async () => {
    const run = logs({ texts: { [LOG]: "a\n" } });
    await run.result;

    expect(run.memory.log).toEqual([]);
  });

  test("follows from where it stopped reading", async () => {
    const run = logs({ texts: { [LOG]: "a\n" } }, 100, true);
    await run.result;

    expect(run.memory.log).toEqual([`follow ${LOG} 2 77`]);
  });

  test("prints what it follows", async () => {
    const run = logs({ texts: { [LOG]: "a\n" } }, 100, true);
    await run.result;

    expect(run.out.at(-1)).toBe("followed\n");
  });
});
