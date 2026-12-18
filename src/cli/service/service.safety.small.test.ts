import { describe, expect, test } from "bun:test";

import { refusalOf, rejection } from "@/cli/service/rejection.test-support";
import { serviceStatus, showLogs, statusLines } from "@/cli/service/service";
import {
  BUN,
  FACTORY_BUSY,
  FACTORY_IDLE,
  fakeHost,
  fakeSay,
  HOME,
  installedPlist,
  LOG,
  NO_DOMAIN_RESULT,
  ROOT,
  runOperation,
  TARGET,
  UNIT,
} from "@/cli/service/service.test-support";

const BIN = "/Users/example/bin";
const PATH_OF_TOOLS = `${BIN}:/usr/bin:/bin`;
const RUNNING = { loaded: true, running: true } as const;
const CHANGED = { LANG: "C" } as const;

// D1: ほかのファクトリーのサーバーが、同じデータを使っていないか。
describe("another factory server", () => {
  test("refuses to install on a new port while a hand-started server runs on 23500", async () => {
    const run = runOperation(
      "install",
      { otherServers: { 23500: FACTORY_IDLE } },
      { flags: { port: "23999" } },
    );
    const error = await refusalOf(run.result);

    expect(error.message).toBe(
      "ポート 23500 で、ほかのサーバーが動いています。",
    );
  });

  test("says to stop the other server first", async () => {
    const run = runOperation("install", {
      otherServers: { 23500: FACTORY_IDLE },
    });
    const error = await refusalOf(run.result);

    expect(error.hint).toContain("先にそのサーバーを止めてください");
  });

  test("changes nothing when it refuses", async () => {
    const run = runOperation("install", {
      otherServers: { 23500: FACTORY_IDLE },
    });
    await refusalOf(run.result);

    expect([run.memory.log, run.launchd.calls]).toEqual([
      [],
      [`print ${TARGET}`],
    ]);
  });

  test.each([23501, 23503, 23509])(
    "refuses when a server runs on %d, a port of bun dev",
    async (port) => {
      const run = runOperation("install", {
        otherServers: { [port]: FACTORY_IDLE },
      });
      const error = await refusalOf(run.result);

      expect(error.message).toContain(`ポート ${port}`);
    },
  );

  test("refuses when a server already runs on the port that was asked for", async () => {
    const run = runOperation(
      "install",
      { otherServers: { 23999: FACTORY_IDLE } },
      { flags: { port: "23999" } },
    );
    const error = await refusalOf(run.result);

    expect(error.message).toContain("ポート 23999");
  });

  test("does not mind a busy answer from something that is not the factory", async () => {
    const run = runOperation("install", {
      otherServers: { 23501: { kind: "unknown", reason: "unreadable" } },
    });
    await run.result;

    expect(run.launchd.calls).toContain(`bootstrap gui/501 ${UNIT}`);
  });

  test("does not refuse because of its own running service", async () => {
    const run = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
      portHeld: true,
    });
    await run.result;

    expect(run.launchd.calls).toContain(`bootstrap gui/501 ${UNIT}`);
  });

  test("refuses when its own service runs on another port and a hand server runs on 23500", async () => {
    const run = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist({ PORT: "23777" }) },
      serverPort: 23777,
      server: FACTORY_IDLE,
      otherServers: { 23500: FACTORY_IDLE },
    });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("ポート 23500");
  });

  test("refuses to start while a hand-started server runs", async () => {
    const run = runOperation("start", {
      texts: { [UNIT]: installedPlist({ PORT: "23777" }) },
      otherServers: { 23500: FACTORY_IDLE },
    });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("ポート 23500");
  });

  test("starts nothing when it refuses to start", async () => {
    const run = runOperation("start", {
      texts: { [UNIT]: installedPlist() },
      otherServers: { 23503: FACTORY_IDLE },
    });
    await refusalOf(run.result);

    expect(run.launchd.calls).toEqual([`print ${TARGET}`]);
  });

  test("refuses to restart a stopped service while a hand-started server runs", async () => {
    const run = runOperation("restart", {
      texts: { [UNIT]: installedPlist() },
      otherServers: { 23502: FACTORY_IDLE },
    });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("ポート 23502");
  });

  test("does not mind another server when the service only has to be stopped", async () => {
    const run = runOperation("stop", {
      texts: { [UNIT]: installedPlist() },
      launchd: RUNNING,
      server: FACTORY_IDLE,
      otherServers: { 23503: FACTORY_IDLE },
    });
    await run.result;

    expect(run.launchd.calls).toContain(`disable ${TARGET}`);
  });
});

// D2: 外せなかったら、定義を書かない。
describe("a reload that fails", () => {
  const BOOTOUT_FAILS = {
    bootout: {
      code: 5,
      stdout: "",
      stderr: "Boot-out failed: 5: Input/output error",
    },
  };

  test("refuses with the output of launchctl", async () => {
    const run = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
      fail: BOOTOUT_FAILS,
    });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("Input/output error");
  });

  test("leaves the plist on the disk as it was", async () => {
    const before = installedPlist(CHANGED);
    const run = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: before },
      server: FACTORY_IDLE,
      fail: BOOTOUT_FAILS,
    });
    await refusalOf(run.result);

    expect(run.memory.texts.get(UNIT)).toBe(before);
  });

  test("writes nothing at all", async () => {
    const run = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
      fail: BOOTOUT_FAILS,
    });
    await refusalOf(run.result);

    expect(run.memory.log).toEqual([]);
  });

  test("tries the reload again at the next install, and does not say there is no change", async () => {
    const first = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
      fail: BOOTOUT_FAILS,
    });
    await refusalOf(first.result);

    const second = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
      server: FACTORY_IDLE,
    });
    await second.result;

    expect(second.out).toContain("サービスを入れ直しました");
  });

  test("replaces the plist in the second install", async () => {
    const first = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
      fail: BOOTOUT_FAILS,
    });
    await refusalOf(first.result);

    const second = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
      server: FACTORY_IDLE,
    });
    await second.result;

    expect(second.memory.texts.get(UNIT)).not.toContain("<key>LANG</key>");
  });

  test("writes the plist only after the old job is gone", async () => {
    const run = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
    });
    await run.result;

    expect(run.events.slice(0, 7)).toEqual([
      "launchctl print",
      "launchctl bootout",
      "launchctl print",
      "mkdir",
      "mkdir",
      `write ${UNIT}`,
      "launchctl enable",
    ]);
  });

  test("keeps the disk and launchd consistent when the bootstrap fails after the write", async () => {
    const first = runOperation("install", {
      fail: {
        bootstrap: { code: 5, stdout: "", stderr: "Bootstrap failed: 5" },
      },
    });
    await refusalOf(first.result);

    const second = runOperation("install", {
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
    });
    await second.result;

    expect(second.launchd.calls).toEqual([
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("says that nothing changed only when the same plist is loaded", async () => {
    const first = runOperation("install");
    await first.result;
    const second = runOperation("install", {
      launchd: RUNNING,
      texts: { [UNIT]: first.memory.texts.get(UNIT) ?? "" },
    });
    await second.result;

    expect(second.out).toEqual([
      "変更はありません。サービスは、すでに入っています。",
    ]);
  });
});

// S2: 外した後、消えるのを待つ。
describe("the wait after the job is booted out", () => {
  test("polls print until the job is gone, before it bootstraps", async () => {
    const run = runOperation("install", {
      launchd: { ...RUNNING, slowUnload: 3 },
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
    });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `bootout ${TARGET}`,
      `print ${TARGET}`,
      `print ${TARGET}`,
      `print ${TARGET}`,
      `print ${TARGET}`,
      `enable ${TARGET}`,
      `bootstrap gui/501 ${UNIT}`,
      `print ${TARGET}`,
    ]);
  });

  test("sleeps a short time between the polls", async () => {
    const run = runOperation("install", {
      launchd: { ...RUNNING, slowUnload: 3 },
      texts: { [UNIT]: installedPlist(CHANGED) },
      server: FACTORY_IDLE,
    });
    await run.result;

    expect(run.sleeps).toEqual([500, 500, 500]);
  });

  test("gives up after 70 seconds and leaves the disk alone", async () => {
    const before = installedPlist(CHANGED);
    const run = runOperation("install", {
      launchd: { ...RUNNING, stuckLoaded: true },
      texts: { [UNIT]: before },
      server: FACTORY_IDLE,
    });
    const error = await refusalOf(run.result);

    expect([error.message, run.memory.texts.get(UNIT), run.memory.log]).toEqual(
      [
        "サービスの読み込みが、消えませんでした。止まるのを待ちましたが、終わりませんでした。",
        before,
        [],
      ],
    );
  });

  test("waited about 70 seconds in all", async () => {
    const run = runOperation("restart", {
      launchd: { ...RUNNING, stuckLoaded: true },
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
    });
    await refusalOf(run.result);

    expect(run.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(70_000);
  });

  test("does not bootstrap when the job did not go away", async () => {
    const run = runOperation("restart", {
      launchd: { ...RUNNING, stuckLoaded: true },
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
    });
    await refusalOf(run.result);

    expect(run.launchd.calls.some((call) => call.startsWith("bootstrap"))).toBe(
      false,
    );
  });
});

// S3: restart は、外して、入れ直す。log の退避は、古いプロセスが消えた後、登録の前。
describe("restart", () => {
  test("rotates the log after the old process is gone and before it bootstraps", async () => {
    const run = runOperation("restart", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist(), [LOG]: "x" },
      sizes: { [LOG]: 20 * 1024 * 1024 },
      server: FACTORY_IDLE,
    });
    await run.result;

    expect(run.events.slice(0, 7)).toEqual([
      "launchctl print",
      "launchctl bootout",
      "launchctl print",
      "mkdir",
      "rotate",
      "launchctl enable",
      "launchctl bootstrap",
    ]);
  });

  test("never uses kickstart for a running service", async () => {
    const run = runOperation("restart", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
    });
    await run.result;

    expect(run.launchd.calls.some((call) => call.startsWith("kickstart"))).toBe(
      false,
    );
  });

  test("creates the log folder", async () => {
    const run = runOperation("restart", {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
    });
    await run.result;

    expect(run.memory.log).toContain(
      `mkdir ${HOME}/Library/Logs/afk-factory 700`,
    );
  });
});

describe("start", () => {
  test("creates the log folder", async () => {
    const run = runOperation("start", { texts: { [UNIT]: installedPlist() } });
    await run.result;

    expect(run.memory.log).toContain(
      `mkdir ${HOME}/Library/Logs/afk-factory 700`,
    );
  });

  test("uses plain kickstart for a job that is loaded but stopped", async () => {
    const run = runOperation("start", {
      texts: { [UNIT]: installedPlist() },
      launchd: { loaded: true, running: false },
    });
    await run.result;

    expect(run.launchd.calls).toContain(`kickstart ${TARGET}`);
  });
});

// S1: 動いているか分からないときは、動いているものとして守る。
describe("a job that is loaded but whose state cannot be read", () => {
  test.each(["stop", "uninstall", "restart", "install"] as const)(
    "guards a run before %s",
    async (operation) => {
      const run = runOperation(operation, {
        launchd: { loaded: true, unreadable: true },
        texts: {
          [UNIT]: installedPlist(operation === "install" ? CHANGED : {}),
        },
        server: FACTORY_BUSY,
        portHeld: true,
      });
      const error = await refusalOf(run.result);

      expect(error.message).toContain("実行が進行中です");
    },
  );

  test("does not report it as running", async () => {
    const { host } = fakeHost({
      launchd: { loaded: true, unreadable: true },
      texts: { [UNIT]: installedPlist() },
    });

    expect((await serviceStatus(host)).running).toBeNull();
  });
});

// D4: 定義が読めなくても、なくても、読み込まれていれば、止めて外せる。
describe("a job that is loaded while its plist is unreadable or missing", () => {
  const UNREADABLE = { texts: { [UNIT]: "this is not a plist" } };

  test("stops a running job with an unreadable plist", async () => {
    const run = runOperation("stop", { ...UNREADABLE, launchd: RUNNING });
    await run.result;

    expect(run.launchd.calls).toEqual([
      `print ${TARGET}`,
      `disable ${TARGET}`,
      `bootout ${TARGET}`,
    ]);
  });

  test("stops a running job with no plist", async () => {
    const run = runOperation("stop", { launchd: RUNNING });
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("guards the default port when it stops such a job", async () => {
    const run = runOperation("stop", {
      ...UNREADABLE,
      launchd: RUNNING,
      server: FACTORY_BUSY,
    });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("実行が進行中です");
  });

  test("stops such a job with --now even while a run is in progress", async () => {
    const run = runOperation(
      "stop",
      { ...UNREADABLE, launchd: RUNNING, server: FACTORY_BUSY },
      { now: true },
    );
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${TARGET}`);
  });

  test("uninstalls a running job with an unreadable plist", async () => {
    const run = runOperation("uninstall", { ...UNREADABLE, launchd: RUNNING });
    await run.result;

    expect(run.launchd.calls).toEqual([`print ${TARGET}`, `bootout ${TARGET}`]);
  });

  test("deletes the unreadable plist", async () => {
    const run = runOperation("uninstall", { ...UNREADABLE, launchd: RUNNING });
    await run.result;

    expect(run.memory.log).toEqual([`remove ${UNIT}`]);
  });

  test("uninstalls a running job with no plist", async () => {
    const run = runOperation("uninstall", { launchd: RUNNING });
    await run.result;

    expect(run.out[0]).toBe(
      "サービスを外しました。ログとデータは、残しています。",
    );
  });

  test("deletes an unreadable plist of a job that is not loaded", async () => {
    const run = runOperation("uninstall", UNREADABLE);
    await run.result;

    expect(run.memory.log).toEqual([`remove ${UNIT}`]);
  });

  test("installs over an unreadable plist while the job runs", async () => {
    const run = runOperation("install", {
      ...UNREADABLE,
      launchd: RUNNING,
      server: FACTORY_IDLE,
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

  test("replaces the unreadable plist", async () => {
    const run = runOperation("install", {
      ...UNREADABLE,
      launchd: RUNNING,
      server: FACTORY_IDLE,
      portHeld: true,
    });
    await run.result;

    expect(run.memory.texts.get(UNIT)).toContain("<key>Label</key>");
  });

  test("applies the run guard when it installs over an unreadable plist", async () => {
    const run = runOperation("install", {
      ...UNREADABLE,
      launchd: RUNNING,
      server: FACTORY_BUSY,
      portHeld: true,
    });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("実行が進行中です");
  });

  test("installs over a running job with no plist", async () => {
    const run = runOperation("install", {
      launchd: RUNNING,
      server: FACTORY_IDLE,
      portHeld: true,
    });
    await run.result;

    expect(run.out).toContain("サービスを入れ直しました");
  });

  test("reads the port of a hand-edited plist", async () => {
    const edited = installedPlist({ PORT: "23777" })
      .replace('<plist version="1.0">', '<plist version="1.0" >')
      .replace("<string>23777</string>", "<string><![CDATA[23777]]></string>")
      .replace("<key>PATH</key>", "<key >PATH</key >");
    const run = runOperation("stop", {
      texts: { [UNIT]: edited },
      launchd: RUNNING,
      serverPort: 23777,
      server: FACTORY_BUSY,
    });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("実行が進行中です");
  });

  test("still refuses to start without a readable plist", async () => {
    const run = runOperation("start", UNREADABLE);
    const error = await refusalOf(run.result);

    expect(error.message).toBe("インストール済みの定義を読めません。");
  });
});

// S4: ログインのセッションがないときは、どの操作も、そう伝える。
describe("a missing login session", () => {
  const NO_SESSION = { fail: { print: NO_DOMAIN_RESULT } };

  test.each(["install", "uninstall", "start", "stop", "restart"] as const)(
    "%s says so and changes nothing",
    async (operation) => {
      const run = runOperation(operation, {
        ...NO_SESSION,
        texts: { [UNIT]: installedPlist() },
      });
      const error = await refusalOf(run.result);

      expect([
        error.message.includes("ログインのセッション"),
        run.memory.log,
      ]).toEqual([true, []]);
    },
  );

  test("status does not say that nothing is installed", async () => {
    const { host } = fakeHost({
      ...NO_SESSION,
      texts: { [UNIT]: installedPlist() },
    });

    expect((await serviceStatus(host)).installed).toBe(true);
  });

  test("status says what went wrong", async () => {
    const { host } = fakeHost({
      ...NO_SESSION,
      texts: { [UNIT]: installedPlist() },
    });

    expect((await serviceStatus(host)).problems.join("\n")).toContain(
      "ログインのセッション",
    );
  });
});

// S5、S9: status は、困りごとを隠さない。
describe("status shows trouble", () => {
  async function problemsOf(options: Parameters<typeof fakeHost>[0]) {
    const { host } = fakeHost(options);
    return (await serviceStatus(host)).problems.join("\n");
  }

  test("is quiet about a healthy service", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: RUNNING,
        server: FACTORY_IDLE,
      }),
    ).toBe("");
  });

  test("warns about a job that started repeatedly and last exited with an error", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: { ...RUNNING, runs: 5, lastExit: "1" },
        server: FACTORY_IDLE,
      }),
    ).toContain("起動に失敗し続けているかもしれません。afkctl service logs");
  });

  test("does not warn about one start that never exited", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: { ...RUNNING, runs: 1 },
        server: FACTORY_IDLE,
      }),
    ).toBe("");
  });

  test("does not warn about two starts that never exited", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: { ...RUNNING, runs: 2 },
        server: FACTORY_IDLE,
      }),
    ).toBe("");
  });

  test("warns about a job that is loaded but not running", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: { loaded: true, running: false, runs: 1 },
      }),
    ).toContain("起動に失敗し続けているかもしれません");
  });

  test("does not warn about a job that is not loaded", async () => {
    expect(await problemsOf({ texts: { [UNIT]: installedPlist() } })).toBe("");
  });

  test("says that bun is gone", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: RUNNING,
        server: FACTORY_IDLE,
        bunExecutable: false,
      }),
    ).toContain(
      `Bun が見つかりません: ${BUN}。afkctl service install をやり直してください。`,
    );
  });

  test("says that the entry of the server is gone", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: RUNNING,
        server: FACTORY_IDLE,
        entryExists: false,
      }),
    ).toContain(
      `サーバーの入口が見つかりません: ${ROOT}/src/server/main.ts。afkctl service install をやり直してください。`,
    );
  });

  test("says that another server holds the port when the service does not run", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: { loaded: true, running: false },
        server: FACTORY_IDLE,
      }),
    ).toContain("別のサーバーが、ポート 23500 で動いています");
  });

  test("says the same when the service is not loaded at all", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        server: FACTORY_IDLE,
      }),
    ).toContain("別のサーバーが、ポート 23500 で動いています");
  });

  test("does not say it when the answer comes from the service itself", async () => {
    expect(
      await problemsOf({
        texts: { [UNIT]: installedPlist() },
        launchd: RUNNING,
        server: FACTORY_IDLE,
      }),
    ).not.toContain("別のサーバー");
  });

  test("reports unreadable plist", async () => {
    expect(await problemsOf({ texts: { [UNIT]: "nope" } })).toContain(
      "定義のファイルを読めません",
    );
  });

  test("prints the problems after the table", async () => {
    const { host } = fakeHost({
      texts: { [UNIT]: installedPlist() },
      launchd: { loaded: true, running: false },
    });
    const lines = statusLines(await serviceStatus(host));

    expect(lines.at(-1)).toContain(
      "注意: 起動に失敗し続けているかもしれません",
    );
  });
});

// S8: 定義がないのに、読み込まれている。
describe("a job that is loaded while its plist is missing", () => {
  test("status shows that it is loaded and running", async () => {
    const { host } = fakeHost({ launchd: RUNNING });

    expect(await serviceStatus(host)).toMatchObject({
      installed: false,
      loaded: true,
      running: true,
      pid: 4242,
    });
  });

  test("status suggests uninstall", async () => {
    const { host } = fakeHost({ launchd: RUNNING });

    expect((await serviceStatus(host)).problems.join("\n")).toContain(
      "afkctl service uninstall で外せます",
    );
  });

  test("the lines say that it is loaded", async () => {
    const { host } = fakeHost({ launchd: RUNNING });

    expect(statusLines(await serviceStatus(host)).join("\n")).toContain(
      "入っていません（ただし、launchd には読み込まれています）",
    );
  });

  test("the lines show the state of the job", async () => {
    const { host } = fakeHost({ launchd: RUNNING });

    expect(statusLines(await serviceStatus(host)).join("\n")).toMatch(
      /状態\s+動いています（pid 4242）/,
    );
  });
});

// S6: 空の要素と相対パスの要素は、書かない。
describe("the PATH that is written", () => {
  test("drops empty and relative entries from the plist", async () => {
    const run = runOperation("install", {
      env: { PATH: `bin::${PATH_OF_TOOLS}:.` },
    });
    await run.result;

    expect(run.memory.texts.get(UNIT)).toContain(
      `<key>PATH</key>\n    <string>${PATH_OF_TOOLS}</string>`,
    );
  });

  test("says how many entries it dropped", async () => {
    const run = runOperation("install", {
      env: { PATH: `bin::${PATH_OF_TOOLS}:.` },
    });
    await run.result;

    expect(run.notes.join("\n")).toContain(
      "PATH から、空の要素と相対パスの要素を、3件除きました。",
    );
  });

  test("runs the tool check on the cleaned PATH", async () => {
    // `claude` は相対パスの要素にだけある。サービスの中では見つからないので、断る。
    const run = runOperation("install", {
      env: { PATH: `bin:/usr/bin` },
      extraExecutables: ["bin/claude"],
      missingTools: ["claude", "gh", "git"],
    });
    const error = await refusalOf(run.result);

    expect(error.message).toBe("claude、gh、git が PATH に見つかりません。");
  });
});

// S7: 消えるかもしれないチェックアウトには、入れない。
describe("the checkout to install from", () => {
  test("refuses a linked git worktree", async () => {
    const run = runOperation("install", { git: "file" });
    const error = await refusalOf(run.result);

    expect(error.message).toBe(
      "このチェックアウトは、git の worktree です。サービスの置き場所にはできません。",
    );
  });

  test("tells to run the afkctl of the checkout that stays", async () => {
    const run = runOperation("install", { git: "file" });
    const error = await refusalOf(run.result);

    expect(error.hint).toBe(
      "残す方のチェックアウトの afkctl で、もう一度実行してください。",
    );
  });

  test("refuses a folder that is not the top of a checkout", async () => {
    const run = runOperation("install", { git: "none" });
    const error = await refusalOf(run.result);

    expect(error.message).toBe(
      "このフォルダは、git のチェックアウトの一番上ではありません。",
    );
  });

  test("writes nothing when it refuses the checkout", async () => {
    const run = runOperation("install", { git: "file" });
    await refusalOf(run.result);

    expect([run.memory.log, run.launchd.calls]).toEqual([[], []]);
  });

  test("accepts the top of a checkout", async () => {
    const run = runOperation("install", { git: "directory" });
    await run.result;

    expect(run.memory.texts.has(UNIT)).toBe(true);
  });
});

// S11: 写さなかったものを、はっきり伝える。
describe("what was not copied", () => {
  test.each([
    ["DATABASE_PATH", "--database"],
    ["AFK_FACTORY_DATA_DIR", "--data-dir"],
    ["PORT", "--port"],
  ])(
    "says that %s was not copied and which flag to use",
    async (name, flag) => {
      const run = runOperation("install", {
        env: { PATH: PATH_OF_TOOLS, [name]: "/Users/example/x" },
      });
      await run.result;

      expect(run.notes).toContain(
        `${name} は、写していません。使うときは、${flag} を付けてください。`,
      );
    },
  );

  test("does not write them", async () => {
    const run = runOperation("install", {
      env: {
        PATH: PATH_OF_TOOLS,
        DATABASE_PATH: "/Users/example/x.db",
        AFK_FACTORY_DATA_DIR: "/Users/example/d",
        PORT: "9999",
      },
    });
    await run.result;

    expect(run.memory.texts.get(UNIT)).not.toMatch(
      /DATABASE_PATH|AFK_FACTORY_DATA_DIR|9999/,
    );
  });

  test("warns about a .env file without reading it", async () => {
    const run = runOperation("install", {
      texts: { [`${ROOT}/.env`]: "PORT=1" },
    });
    await run.result;

    expect(run.notes.join("\n")).toContain(
      ".env があります。サーバーは、起動のときに読み込みます（中身は、読んでいません）。",
    );
  });

  test("never opens a .env file", async () => {
    const run = runOperation("install", {
      texts: { [`${ROOT}/.env`]: "A=1", [`${ROOT}/.env.production`]: "B=2" },
    });
    await run.result;

    expect(run.memory.reads.filter((path) => path.includes("/.env"))).toEqual(
      [],
    );
  });

  test("names both files when both exist", async () => {
    const run = runOperation("install", {
      texts: { [`${ROOT}/.env`]: "A=1", [`${ROOT}/.env.production`]: "B=2" },
    });
    await run.result;

    expect(run.notes.join("\n")).toContain(".env、.env.production があります");
  });

  test("says in the places that .env may change them", async () => {
    const run = runOperation("install", {
      texts: { [`${ROOT}/.env.production`]: "B=2" },
    });
    await run.result;

    expect(run.out).toContain(
      "  （.env.production の値で、変わることがあります）",
    );
  });

  test("says nothing about .env when there is none", async () => {
    const run = runOperation("install");
    await run.result;

    expect(run.notes.join("\n")).not.toContain(".env");
  });
});

// 起こした後に、サーバーが答えるのを確かめる。
describe("the check that the server answers", () => {
  test("says that the service started when the server answers", async () => {
    const run = runOperation("install");
    await run.result;

    expect(run.out).toContain("起動しました（pid 4242）。");
  });

  test("polls until the server answers", async () => {
    const run = runOperation("install", { afterStart: { kind: "none" } });
    await run.result;

    expect(run.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(
      20_000,
    );
  });

  test("says that it was loaded but has not answered yet", async () => {
    const run = runOperation("install", { afterStart: { kind: "none" } });
    await run.result;

    expect(run.out.slice(-2)).toEqual([
      "サービスを読み込みましたが、サーバーは、まだ答えていません。",
      "afkctl service logs で、起動のようすを確かめてください。",
    ]);
  });

  test("does not say that it started when the server does not answer", async () => {
    const run = runOperation("restart", {
      texts: { [UNIT]: installedPlist() },
      launchd: RUNNING,
      server: FACTORY_IDLE,
      afterStart: { kind: "unknown", reason: "timeout" },
    });
    await run.result;

    expect(run.out.some((line) => line.startsWith("再起動しました"))).toBe(
      false,
    );
  });
});

// root では動かさない。
describe("root", () => {
  test.each(["install", "uninstall", "start", "stop", "restart"] as const)(
    "%s refuses to run as root",
    async (operation) => {
      const run = runOperation(operation, { uid: 0 });
      const error = await refusalOf(run.result);

      expect(error.message).toBe("root では、サービスのコマンドを使えません。");
    },
  );

  test("status refuses to run as root", async () => {
    const { host } = fakeHost({ uid: 0 });

    expect((await rejection(serviceStatus(host))).message).toContain("root");
  });

  test("logs refuses to run as root", async () => {
    const { host } = fakeHost({ uid: 0, texts: { [LOG]: "a\n" } });

    expect(
      (
        await rejection(
          showLogs({ host, say: fakeSay().say }, { lines: 10, follow: false }),
        )
      ).message,
    ).toContain("root");
  });

  test("changes nothing when it refuses", async () => {
    const run = runOperation("install", { uid: 0 });
    await refusalOf(run.result);

    expect([run.memory.log, run.launchd.calls]).toEqual([[], []]);
  });

  test("an unknown uid is not root", async () => {
    const run = runOperation("install", { uid: undefined });
    await run.result;

    expect(run.memory.texts.has(UNIT)).toBe(true);
  });
});

describe("status with odd definitions and odd failures", () => {
  test("falls back to the entry of the server when the plist names only bun", async () => {
    const text = installedPlist().replace(
      "    <string>src/server/main.ts</string>\n",
      "",
    );
    const { host } = fakeHost({ texts: { [UNIT]: text }, launchd: RUNNING });

    expect((await serviceStatus(host)).problems).toEqual([]);
  });

  test("answers null for bun when the plist has no arguments", async () => {
    const text = installedPlist().replace(
      /<array>[\s\S]*?<\/array>/,
      "<array/>",
    );
    const { host } = fakeHost({ texts: { [UNIT]: text } });

    expect((await serviceStatus(host)).bun).toBeNull();
  });

  test("tells about a failure that is not a CliError", async () => {
    const fake = fakeHost({ texts: { [UNIT]: installedPlist() } });
    const backend = fake.host.backend;
    if (backend === undefined) throw new Error("no backend");
    const host = {
      ...fake.host,
      backend: {
        ...backend,
        inspect: async () => {
          throw new Error("boom");
        },
      },
    };

    expect((await serviceStatus(host)).problems.join("\n")).toContain(
      "launchd に問い合わせられませんでした: Error: boom",
    );
  });
});
