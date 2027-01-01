import { describe, expect, test } from "bun:test";

import { refusalOf } from "@/cli/service/rejection.test-support";
import {
  FACTORY_BUSY,
  FACTORY_IDLE,
  FACTORY_WORKING,
  installedPlist,
  ROOT,
  UNIT,
} from "@/cli/service/service.test-support";
import {
  BACKUPS,
  DATABASE,
  NEW_BUN,
  runUpdate,
  sha,
  short,
  WRONG_VERSION_AFTER_START,
} from "@/cli/service/update.test-support";

// 更新の本体の、止めてから起こすまでの確かめ。

const OLD = `v1.0.0 (${short(1)})`;
const NEW = `v1.1.0 (${short(2)})`;
const GIT = "/Users/example/bin/git";
const MISE = "/Users/example/bin/mise";

// 止めてからの、主な手順だけを、起きた順に抜き出す。
const STEPS = [
  "hold server",
  "launchctl bootout",
  "git merge --quiet",
  "git checkout --quiet",
  "git reset --quiet",
  "mise install",
  "bun install",
  "launchctl bootstrap",
] as const;

function stepsOf(events: readonly string[]): string[] {
  return events.filter((event) => STEPS.some((step) => event.startsWith(step)));
}

describe("the stages of an update as steps", () => {
  test("shows the fetch, the stop, the tools and the start", async () => {
    const run = runUpdate();
    await run.result;

    expect(
      run.steps.map((step) => [step.doing, step.ended, step.text]),
    ).toEqual([
      ["最新のリリースを確認しています", "clear", undefined],
      ["作業の区切りを待っています", "done", "作業の区切りで止めました"],
      [
        "ツールと依存をインストールしています",
        "done",
        "ツールと依存をインストールしました",
      ],
      [
        "サーバーの答えを待っています",
        "done",
        "新しいバージョンで起動しました",
      ],
    ]);
  });

  test("marks the stage that failed and shows the way back", async () => {
    const run = runUpdate({ miseFailsOn: [1] });
    await refusalOf(run.result);

    expect(
      run.steps.slice(2).map((step) => [step.doing, step.ended, step.text]),
    ).toEqual([
      [
        "ツールと依存をインストールしています",
        "fail",
        "ツールと依存をインストールできませんでした",
      ],
      ["元のバージョンに戻しています", "done", "元のバージョンに戻しました"],
      [
        "元のバージョンのサーバーの応答を待っています",
        "done",
        "元のバージョンで起動しました",
      ],
    ]);
  });

  test("marks the wait for the new server when it does not answer", async () => {
    const run = runUpdate({ answerAfterStart: () => ({ kind: "none" }) });
    await refusalOf(run.result);

    expect(
      run.steps.find((step) => step.doing === "サーバーの答えを待っています"),
    ).toEqual({
      doing: "サーバーの答えを待っています",
      ended: "fail",
      text: "新しいサーバーが、答えませんでした",
    });
  });

  test("marks the wait for the new server when it names another version", async () => {
    const run = runUpdate(WRONG_VERSION_AFTER_START);
    await refusalOf(run.result);

    expect(
      run.steps.find((step) => step.doing === "サーバーの答えを待っています")
        ?.text,
    ).toBe("新しいサーバーのバージョンが更新先と違います");
  });

  test("leaves nothing of the stop when a run in progress refuses it", async () => {
    const run = runUpdate({ server: FACTORY_WORKING });
    await refusalOf(run.result);

    expect(
      run.steps.find((step) => step.doing === "作業の区切りを待っています")
        ?.ended,
    ).toBe("clear");
  });
});

describe("a successful update", () => {
  test("says what it updated", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.out.at(-1)).toBe(`更新しました: ${OLD} → ${NEW}`);
  });

  test("moves the checkout to the commit that it verified", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.world.state.head).toBe(sha(2));
  });

  test("merges the commit fast-forward when on a branch", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.world.calls).toContain(
      `${GIT} -C ${ROOT} merge --quiet --ff-only ${sha(2)}`,
    );
  });

  test("checks the commit out detached when HEAD is detached", async () => {
    const run = runUpdate({ branch: undefined });
    await run.result;

    expect(run.world.calls).toContain(
      `${GIT} -C ${ROOT} checkout --quiet --detach ${sha(2)}`,
    );
  });

  test("holds, stops, moves, installs and starts, in this order", async () => {
    const run = runUpdate();
    await run.result;

    expect(stepsOf(run.events)).toEqual([
      "hold server",
      "launchctl bootout",
      `git merge --quiet --ff-only ${sha(2)}`,
      "mise install",
      "bun install --frozen-lockfile",
      "launchctl bootstrap",
    ]);
  });

  test("runs mise install in the checkout of the service", async () => {
    const run = runUpdate();
    await run.result;

    expect(
      run.world.toolCalls.find((call) => call.command[0] === MISE)?.cwd,
    ).toBe(ROOT);
  });

  test("installs only the tools that the checkout names", async () => {
    const run = runUpdate({
      miseToml: '[tools]\nbun = "1.5.0"\n"npm:x" = { version = "1" }\n',
    });
    await run.result;

    expect(
      run.world.toolCalls.find((call) => call.command[1] === "install")
        ?.command,
    ).toEqual([MISE, "install", "bun", "npm:x"]);
  });

  test.each([
    ["is broken", "[tools\n"],
    ["names no tool", "[env]\n"],
  ])(
    "leaves the choice of the tools to mise when mise.toml %s",
    async (_name, miseToml) => {
      const run = runUpdate({ miseToml });
      await run.result;

      expect(
        run.world.toolCalls.find((call) => call.command[1] === "install")
          ?.command,
      ).toEqual([MISE, "install"]);
    },
  );

  test("runs bun install with the Bun of the checkout, frozen to the lockfile", async () => {
    const run = runUpdate();
    await run.result;

    expect(
      run.world.toolCalls.find(
        (call) => call.command[2] === "--frozen-lockfile",
      ),
    ).toMatchObject({
      command: ["/Users/example/.mise/bin/bun", "install", "--frozen-lockfile"],
      cwd: ROOT,
    });
  });

  test("gives the installers the PATH and the user of the shell", async () => {
    const run = runUpdate();
    await run.result;

    expect(
      run.world.toolCalls.find((call) => call.command[0] === MISE)?.env,
    ).toEqual({
      PATH: "/Users/example/bin:/usr/bin:/bin",
      HOME: "/Users/example",
      USER: "example",
    });
  });

  test("gives the installers the whole environment of the shell", async () => {
    const run = runUpdate({
      fakeOptions: {
        env: {
          PATH: "/Users/example/bin:/usr/bin:/bin",
          HOME: "/Users/example",
          USER: "example",
          MISE_DATA_DIR: "/data/mise",
          HTTPS_PROXY: "http://proxy.example:8080",
          GIT_DIR: "/elsewhere",
        },
      },
    });
    await run.result;

    expect(
      run.world.toolCalls.find((call) => call.command[0] === MISE)?.env,
    ).toMatchObject({
      MISE_DATA_DIR: "/data/mise",
      HTTPS_PROXY: "http://proxy.example:8080",
    });
  });

  test("runs the installers in a group of their own, to stop them as a whole", async () => {
    const run = runUpdate();
    await run.result;

    expect(
      run.world.toolCalls
        .filter(
          (call) =>
            call.command[0] === MISE || call.command[2] === "--frozen-lockfile",
        )
        .map((call) => call.killGroup),
    ).toEqual([true, true]);
  });

  test("waits up to 120 seconds for the new server", async () => {
    const run = runUpdate({
      answerAfterStart: ({ index }) =>
        index === 1 ? { kind: "none" as const } : FACTORY_IDLE,
    });
    await refusalOf(run.result);

    expect(run.out).toContain("サーバーが答えるのを待っています（最長120秒）…");
  });

  test("keeps the definition when the Bun does not change", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.memory.texts.get(UNIT)).toBe(installedPlist());
  });

  test("does not write the definition when the Bun does not change", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.memory.log.filter((line) => line === `write ${UNIT}`)).toEqual(
      [],
    );
  });

  test("replaces only the Bun of the definition when the Bun changes", async () => {
    const run = runUpdate({ bunAfterUpdate: NEW_BUN });
    await run.result;

    expect(run.memory.texts.get(UNIT)).toBe(
      installedPlist().replace("/Users/example/.mise/bin/bun", NEW_BUN),
    );
  });

  test("keeps the mode of the definition when the Bun changes", async () => {
    const run = runUpdate({ bunAfterUpdate: NEW_BUN });
    await run.result;

    expect(run.memory.modes.get(UNIT)).toBe(0o600);
  });

  test("says that it replaced the Bun", async () => {
    const run = runUpdate({ bunAfterUpdate: NEW_BUN });
    await run.result;

    expect(run.out).toContain(`定義の Bun を書き換えました: ${NEW_BUN}`);
  });

  describe("the tools on the PATH of the definition", () => {
    const INSTALLS = "/Users/example/.local/share/mise/installs";
    const OLD_PATH = `/Users/example/bin:${INSTALLS}/gh/1/bin:/usr/bin:/bin`;
    const NEW_PATH = `/Users/example/bin:${INSTALLS}/gh/2/bin:/usr/bin:/bin`;
    const NEW_GH = {
      installedPath: OLD_PATH,
      binPaths: [`${INSTALLS}/gh/2/bin`],
    };

    test("replaces the folder of a tool whose version changed", async () => {
      const run = runUpdate(NEW_GH);
      await run.result;

      expect(run.memory.texts.get(UNIT)).toBe(
        installedPlist({ PATH: NEW_PATH }),
      );
    });

    test("says that it replaced the PATH", async () => {
      const run = runUpdate(NEW_GH);
      await run.result;

      expect(run.out).toContain(
        "定義の PATH を新しいツールの場所に書き換えました",
      );
    });

    test("replaces the Bun and the PATH together", async () => {
      const run = runUpdate({ ...NEW_GH, bunAfterUpdate: NEW_BUN });
      await run.result;

      expect(run.memory.texts.get(UNIT)).toBe(
        installedPlist({ PATH: NEW_PATH }).replace(
          "/Users/example/.mise/bin/bun",
          NEW_BUN,
        ),
      );
    });

    test("does not write the definition when the folders are current", async () => {
      const run = runUpdate({ ...NEW_GH, installedPath: NEW_PATH });
      await run.result;

      expect(run.memory.log.filter((line) => line === `write ${UNIT}`)).toEqual(
        [],
      );
    });

    test("keeps the PATH and says so when mise does not answer", async () => {
      const run = runUpdate({ ...NEW_GH, binPaths: "fails" });
      await run.result;

      expect([
        run.memory.texts.get(UNIT),
        run.out.some((line) => line.includes("PATH は変えていません")),
      ]).toEqual([installedPlist({ PATH: OLD_PATH }), true]);
    });

    test("updates a definition that has no PATH without adding one", async () => {
      const run = runUpdate({ ...NEW_GH, installedPath: null });
      await run.result;

      expect(run.memory.texts.get(UNIT)).not.toContain("<key>PATH</key>");
    });

    test("asks mise in the checkout of the service", async () => {
      const run = runUpdate(NEW_GH);
      await run.result;

      expect(
        run.world.toolCalls.find((call) => call.command[1] === "bin-paths")
          ?.cwd,
      ).toBe(ROOT);
    });

    test("restores the PATH when the update fails", async () => {
      const run = runUpdate({ ...WRONG_VERSION_AFTER_START, ...NEW_GH });
      await refusalOf(run.result);

      expect(run.memory.texts.get(UNIT)).toBe(
        installedPlist({ PATH: OLD_PATH }),
      );
    });
  });

  test("tells where the database was backed up when migrations ran", async () => {
    const run = runUpdate({ backupOnNewStart: true });
    await run.result;

    expect(run.out.at(-1)).toBe(
      `DB のマイグレーションを当てました。当てる前の DB: ${BACKUPS}/2026-12-19T00-00-01.db`,
    );
  });

  test("does not mention a backup that was there before", async () => {
    const run = runUpdate({ backups: ["2026-12-01T00-00-00.db"] });
    await run.result;

    expect(run.out.at(-1)).toBe(`更新しました: ${OLD} → ${NEW}`);
  });
});

describe("a service that was not running", () => {
  const STOPPED = { stopped: true, server: { kind: "none" as const } };

  test("is updated", async () => {
    const run = runUpdate(STOPPED);
    await run.result;

    expect(run.world.state.head).toBe(sha(2));
  });

  test("installs the tools and the dependencies, and does not start", async () => {
    const run = runUpdate(STOPPED);
    await run.result;

    expect(stepsOf(run.events)).toEqual([
      `git merge --quiet --ff-only ${sha(2)}`,
      "mise install",
      "bun install --frozen-lockfile",
    ]);
  });

  test("says that it did not start and how to", async () => {
    const run = runUpdate(STOPPED);
    await run.result;

    expect(run.out.slice(-3)).toEqual([
      `更新しました: ${OLD} → ${NEW}`,
      "サービスは読み込まれていなかった（afktory service stop で止めたものなど）ので、起動していません。afktory service start で起動すると、新しいバージョンで動きます。",
      "起動していないので、サーバーのバージョンは確認していません。",
    ]);
  });

  test("does not hold the server", async () => {
    const run = runUpdate(STOPPED);
    await run.result;

    expect(run.holdRequests).toEqual([]);
  });

  test("replaces the Bun of the definition", async () => {
    const run = runUpdate({ ...STOPPED, bunAfterUpdate: NEW_BUN });
    await run.result;

    expect(run.memory.texts.get(UNIT)).toBe(
      installedPlist().replace("/Users/example/.mise/bin/bun", NEW_BUN),
    );
  });

  test("starts a service that was loaded but not running", async () => {
    const run = runUpdate({
      stopped: false,
      loadedButStopped: true,
      server: { kind: "none" },
    });
    await run.result;

    expect([run.launchd.state.loaded, run.starts]).toEqual([true, [sha(2)]]);
  });

  test("goes back, without starting, when the update fails", async () => {
    const run = runUpdate({ ...STOPPED, miseFailsOn: [1] });
    const error = await refusalOf(run.result);

    expect([
      run.world.state.head,
      run.launchd.state.loaded,
      error.hint,
    ]).toEqual([
      sha(1),
      false,
      `元のバージョン ${OLD} に戻しました。\nサービスは、止めたままです。更新の前から、読み込まれていませんでした。`,
    ]);
  });

  test("does not tell to start it when it cannot go back", async () => {
    const run = runUpdate({ ...STOPPED, mergeFails: true, rewindFails: true });

    expect((await refusalOf(run.result)).hint).not.toContain(
      "afktory service start",
    );
  });
});

describe("waiting for the work of the server before stopping", () => {
  test("asks the server to hold new work even when nothing is running", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.holdRequests).toEqual([{ port: 23500, seconds: 60 }]);
  });

  test("does not say that it waits when nothing is running", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.out).not.toContain(
      "サーバーの処理が終わるのを待っています（最長30秒）…",
    );
  });

  test("goes on without a hold for a server that cannot hold", async () => {
    const run = runUpdate({ fakeOptions: { holdResult: "unsupported" } });
    await run.result;

    expect(run.out.at(-1)).toBe(`更新しました: ${OLD} → ${NEW}`);
  });

  test("waits for a process of the server to end", async () => {
    const run = runUpdate({
      server: FACTORY_WORKING,
      fakeOptions: { afterHold: [FACTORY_WORKING, FACTORY_IDLE] },
    });
    await run.result;

    expect(run.out[1]).toBe(
      "サーバーの処理が終わるのを待っています（最長30秒）…",
    );
  });

  test("says that it waits when work slips in after the first answer", async () => {
    const run = runUpdate({
      server: FACTORY_IDLE,
      fakeOptions: { afterHold: [FACTORY_WORKING, FACTORY_IDLE] },
    });
    await run.result;

    expect(run.out).toContain(
      "サーバーの処理が終わるのを待っています（最長30秒）…",
    );
  });

  test("refuses while a run is in progress", async () => {
    const run = runUpdate({ server: FACTORY_BUSY });

    expect((await refusalOf(run.result)).message).toBe(
      "実行が進行中です。今更新すると、進行中の実行は一時停止になります。",
    );
  });

  test("changes nothing while a run is in progress", async () => {
    const run = runUpdate({ server: FACTORY_BUSY });
    await refusalOf(run.result);

    expect(stepsOf(run.events)).toEqual([]);
  });

  test("updates while a run is in progress with --now", async () => {
    const run = runUpdate({ server: FACTORY_BUSY }, { now: true });
    await run.result;

    expect(run.out.at(-1)).toBe(`更新しました: ${OLD} → ${NEW}`);
  });

  test("does not hold the server with --now", async () => {
    const run = runUpdate({ server: FACTORY_BUSY }, { now: true });
    await run.result;

    expect(run.holdRequests).toEqual([]);
  });

  test("releases the hold when the service cannot be stopped", async () => {
    const run = runUpdate({
      fakeOptions: {
        fail: { bootout: { code: 1, stdout: "", stderr: "launchd is busy" } },
      },
    });
    await refusalOf(run.result);

    expect(run.releases).toEqual([23500]);
  });

  test("does not touch the checkout when the service cannot be stopped", async () => {
    const run = runUpdate({
      fakeOptions: {
        fail: { bootout: { code: 1, stdout: "", stderr: "launchd is busy" } },
      },
    });
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(1));
  });
});

describe("an update that fails before the database moves", () => {
  // 1回目の起動は、更新先と違う版を名乗る。2回目(戻した後)は、そのときの版を名乗る。
  const WRONG_VERSION = {
    answerAfterStart: ({ index, head }: { index: number; head: string }) =>
      index === 1
        ? ({
            kind: "factory",
            running: false,
            inFlight: false,
            tag: "v0.9.0",
            commit: "abcdef0",
          } as const)
        : ({
            kind: "factory",
            running: false,
            inFlight: false,
            tag: "v1.0.0",
            commit: head.slice(0, 7),
          } as const),
  };

  test("says what went wrong", async () => {
    const run = runUpdate(WRONG_VERSION);

    expect((await refusalOf(run.result)).message).toBe(
      `更新に失敗しました: 新しいサーバーのバージョンが更新先と違います。更新先: ${NEW}、サーバー: v0.9.0 (abcdef0)`,
    );
  });

  test("goes back to the old commit", async () => {
    const run = runUpdate(WRONG_VERSION);
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(1));
  });

  test("resets a branch with --keep", async () => {
    const run = runUpdate(WRONG_VERSION);
    await refusalOf(run.result);

    expect(run.world.calls).toContain(
      `${GIT} -C ${ROOT} reset --quiet --keep ${sha(1)}`,
    );
  });

  test("checks the old commit out again when HEAD was detached", async () => {
    const run = runUpdate({ ...WRONG_VERSION, branch: undefined });
    await refusalOf(run.result);

    expect(run.world.calls).toContain(
      `${GIT} -C ${ROOT} checkout --quiet --detach ${sha(1)}`,
    );
  });

  test("installs the tools and the dependencies of the old version", async () => {
    const run = runUpdate(WRONG_VERSION);
    await refusalOf(run.result);

    expect(stepsOf(run.events)).toEqual([
      "hold server",
      "launchctl bootout",
      `git merge --quiet --ff-only ${sha(2)}`,
      "mise install",
      "bun install --frozen-lockfile",
      "launchctl bootstrap",
      "launchctl bootout",
      `git reset --quiet --keep ${sha(1)}`,
      "mise install",
      "bun install --frozen-lockfile",
      "launchctl bootstrap",
    ]);
  });

  test("starts the old version again", async () => {
    const run = runUpdate(WRONG_VERSION);
    await refusalOf(run.result);

    expect(run.launchd.state.loaded).toBe(true);
  });

  test("tells that it returned to the old version", async () => {
    const run = runUpdate(WRONG_VERSION);

    expect((await refusalOf(run.result)).hint).toBe(
      `元のバージョン ${OLD} に戻しました。\nサービスは元のバージョンで動いています。`,
    );
  });

  test("restores the definition when it had replaced the Bun", async () => {
    const run = runUpdate({ ...WRONG_VERSION, bunAfterUpdate: NEW_BUN });
    await refusalOf(run.result);

    expect(run.memory.texts.get(UNIT)).toBe(installedPlist());
  });

  test.each([
    [
      "mise install fails",
      { miseFailsOn: [1] },
      "mise install が失敗しました。",
    ],
    [
      "bun install fails",
      { bunInstallFailsOn: [1] },
      "bun install が失敗しました。",
    ],
    [
      "the fast-forward fails",
      { mergeFails: true },
      "チェックアウトを新しいバージョンに進められませんでした。",
    ],
  ])("goes back when %s", async (_name, options, message) => {
    const run = runUpdate(options);
    const error = await refusalOf(run.result);

    expect([
      error.message,
      run.world.state.head,
      run.launchd.state.loaded,
    ]).toEqual([`更新に失敗しました: ${message}`, sha(1), true]);
  });

  test("goes back when the new server does not answer in time", async () => {
    const run = runUpdate({
      answerAfterStart: ({ index, head }) =>
        index === 1
          ? { kind: "none" as const }
          : {
              kind: "factory",
              running: false,
              inFlight: false,
              tag: "v1.0.0",
              commit: head.slice(0, 7),
            },
    });
    const error = await refusalOf(run.result);

    expect([error.message, run.world.state.head]).toEqual([
      "更新に失敗しました: 新しいサーバーが、時間内に答えませんでした。",
      sha(1),
    ]);
  });
});

describe("an update that the new server refuses the access key of", () => {
  const REFUSED = { kind: "unknown", reason: "unauthorized" } as const;

  test("goes back and says why", async () => {
    const run = runUpdate({
      answerAfterStart: ({ index, head }) =>
        index === 1
          ? REFUSED
          : {
              kind: "factory",
              running: false,
              inFlight: false,
              tag: "v1.0.0",
              commit: head.slice(0, 7),
            },
    });
    const error = await refusalOf(run.result);

    expect([error.message, run.world.state.head]).toEqual([
      "更新に失敗しました: 新しいサーバーが、アクセスキーを受け付けませんでした。",
      sha(1),
    ]);
  });

  test("says so when the old server refuses it too", async () => {
    const run = runUpdate({ answerAfterStart: () => REFUSED });
    const error = await refusalOf(run.result);

    expect(error.hint).toContain(
      "元のバージョンに戻す操作も失敗しました: 元のバージョンのサーバーがアクセスキーを受け付けませんでした。",
    );
  });

  test.each([
    ["the new server alone", 1],
    ["both servers", Number.POSITIVE_INFINITY],
  ])("gives the next step for %s", async (_case, refusals) => {
    const run = runUpdate({
      answerAfterStart: ({ index, head }) =>
        index <= refusals
          ? REFUSED
          : {
              kind: "factory",
              running: false,
              inFlight: false,
              tag: "v1.0.0",
              commit: head.slice(0, 7),
            },
    });
    const error = await refusalOf(run.result);

    expect(error.hint).toContain(
      "afktory service restart --now で起こし直してください。",
    );
  });
});

describe("an update that fails after the database moved", () => {
  test("does not go back", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
    });
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(2));
  });

  test("leaves the service stopped", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
    });
    await refusalOf(run.result);

    expect(run.launchd.state.loaded).toBe(false);
  });

  test("does not start the service again", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
    });
    await refusalOf(run.result);

    expect(run.starts).toHaveLength(1);
  });

  test("names the backup, the guides and how to start again", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
    });

    expect((await refusalOf(run.result)).hint).toBe(
      [
        "DB のマイグレーションが始まっていたので、元のバージョンには戻していません。",
        `マイグレーションの前の DB: ${BACKUPS}/2026-12-19T00-00-01.db`,
        "サービスは、止めたままです。",
        `元のバージョンに戻すときは、${ROOT}/docs/reference/data.md の「戻す」と、${ROOT}/docs/reference/upgrading.md の「古いバージョンに戻すとき」に従ってください。`,
        "原因を直して、新しいバージョンのまま起動するときは、afktory service start を実行してください。",
      ].join("\n"),
    );
  });

  test("does not count a backup that was there before", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backups: ["2026-12-01T00-00-00.db"],
      backupOnNewStart: true,
    });
    const error = await refusalOf(run.result);

    expect(error.hint).not.toContain("2026-12-01T00-00-00.db");
  });

  test("does not go back when it cannot tell whether the database moved", async () => {
    const run = runUpdate({ ...WRONG_VERSION_AFTER_START, listFails: "after" });
    const error = await refusalOf(run.result);

    expect([
      run.world.state.head,
      run.launchd.state.loaded,
      error.hint,
    ]).toEqual([
      sha(2),
      false,
      [
        "DB の退避のフォルダを読めなかったので、マイグレーションが始まったかを確認できませんでした。",
        `フォルダ: ${BACKUPS}`,
        "サービスは、止めたままです。",
        `元のバージョンに戻すときは、${ROOT}/docs/reference/data.md の「戻す」と、${ROOT}/docs/reference/upgrading.md の「古いバージョンに戻すとき」に従ってください。`,
        "原因を直して、新しいバージョンのまま起動するときは、afktory service start を実行してください。",
      ].join("\n"),
    ]);
  });
});

describe("an update without a folder of backups", () => {
  test("succeeds", async () => {
    const run = runUpdate({ noBackupsFolder: true });
    await run.result;

    expect(run.out.at(-1)).toBe(`更新しました: ${OLD} → ${NEW}`);
  });
});

describe("an update whose backups cannot be listed afterwards", () => {
  test("still says that it updated", async () => {
    const run = runUpdate({ listFails: "after" });
    await run.result;

    expect(run.out.at(-1)).toBe(`更新しました: ${OLD} → ${NEW}`);
  });
});

describe("an update that fails before it moves the checkout", () => {
  const BIG_LOG = {
    "/Users/example/Library/Logs/afktory/server.log": 20 * 1024 * 1024,
  };

  test("does not touch the checkout again", async () => {
    const run = runUpdate({
      logRotateFails: true,
      fakeOptions: { sizes: BIG_LOG },
    });
    await refusalOf(run.result);

    expect(
      run.world.calls.some((call) =>
        /-C \S+ (merge|reset|checkout) /.test(call),
      ),
    ).toBe(false);
  });

  test("starts the old version again", async () => {
    const run = runUpdate({
      logRotateFails: true,
      fakeOptions: { sizes: BIG_LOG },
    });
    const error = await refusalOf(run.result);

    expect([error.message, run.launchd.state.loaded]).toEqual([
      "更新に失敗しました: Error: busy",
      true,
    ]);
  });
});

describe("an exception that is not a refusal", () => {
  test("is reported by its text", async () => {
    const run = runUpdate({ miseThrows: true, backupOnNewStart: false });

    expect((await refusalOf(run.result)).message).toBe(
      "更新に失敗しました: Error: mise exploded",
    );
  });
});

describe("a service that cannot be stopped while it recovers", () => {
  test("still tells where the backup is", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
      unloadFailsOn: [2],
    });

    expect((await refusalOf(run.result)).hint).toContain(
      `マイグレーションの前の DB: ${BACKUPS}/2026-12-19T00-00-01.db`,
    );
  });
});

describe("when the database may have been created by the failed start", () => {
  const NO_ANSWER = { answerAfterStart: () => ({ kind: "none" as const }) };
  const FRESH = { ...NO_ANSWER, noDatabase: true };

  test("does not go back when the release adds migrations", async () => {
    const run = runUpdate({ ...FRESH, migrationsAdded: true });
    await refusalOf(run.result);

    expect([run.world.state.head, run.launchd.state.loaded]).toEqual([
      sha(2),
      false,
    ]);
  });

  test("says why, and that there is no backup", async () => {
    const run = runUpdate({ ...FRESH, migrationsAdded: true });

    expect((await refusalOf(run.result)).hint).toBe(
      [
        "更新の前には DB がなく、新しいバージョンはマイグレーションを追加しています。",
        "起動の途中で失敗しても、DB が作られて、マイグレーションが当たったかもしれません。元のバージョンには戻していません。",
        `DB: ${DATABASE}`,
        "戻す DB の退避は、ありません。元のバージョンに戻すなら、DB（と -wal、-shm）を消すと、元のバージョンが作り直します。",
        "サービスは、止めたままです。",
        `元のバージョンに戻すときは、${ROOT}/docs/reference/data.md の「戻す」と、${ROOT}/docs/reference/upgrading.md の「古いバージョンに戻すとき」に従ってください。`,
        "原因を直して、新しいバージョンのまま起動するときは、afktory service start を実行してください。",
      ].join("\n"),
    );
  });

  test("goes back when the release adds no migrations", async () => {
    const run = runUpdate({
      noDatabase: true,
      migrationsAdded: false,
      answerAfterStart: ({ index, head }) =>
        index === 1
          ? { kind: "none" as const }
          : {
              kind: "factory",
              running: false,
              inFlight: false,
              tag: "v1.0.0",
              commit: head.slice(0, 7),
            },
    });
    await refusalOf(run.result);

    expect([run.world.state.head, run.launchd.state.loaded]).toEqual([
      sha(1),
      true,
    ]);
  });

  test("looks at the migrations folder of the drizzle config", async () => {
    const run = runUpdate({ ...FRESH, migrationsAdded: true });
    await refusalOf(run.result);

    expect(run.world.calls.find((call) => call.includes(" diff "))).toBe(
      `${GIT} -C ${ROOT} diff --no-renames --name-only --diff-filter=A ${sha(1)} ${sha(2)} -- ./src/server/infrastructure/db/migrations`,
    );
  });

  test.each([
    ["git cannot tell", { diffFails: true }],
    ["the drizzle config is missing", { drizzleConfig: "missing" as const }],
    [
      "the drizzle config has no folder",
      { drizzleConfig: "unparsable" as const },
    ],
  ])("does not go back when %s", async (_name, extra) => {
    const run = runUpdate({ ...FRESH, ...extra });
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(2));
  });

  test("goes back when the database existed and no backup appeared", async () => {
    const run = runUpdate({ ...NO_ANSWER, migrationsAdded: true });
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(1));
  });

  test("goes back when the failure came before the start", async () => {
    const run = runUpdate({
      noDatabase: true,
      migrationsAdded: true,
      miseFailsOn: [1],
    });
    await refusalOf(run.result);

    expect([run.world.state.head, run.launchd.state.loaded]).toEqual([
      sha(1),
      true,
    ]);
  });

  test("does not look at the migrations when the failure came before the start", async () => {
    const run = runUpdate({
      noDatabase: true,
      migrationsAdded: true,
      miseFailsOn: [1],
    });
    await refusalOf(run.result);

    expect(run.world.calls.some((call) => call.includes(" diff "))).toBe(false);
  });
});

describe("an update that cannot go back", () => {
  const NO_ANSWER = { answerAfterStart: () => ({ kind: "none" as const }) };

  test("leaves the service stopped", async () => {
    const run = runUpdate({ ...NO_ANSWER });
    await refusalOf(run.result);

    expect(run.launchd.state.loaded).toBe(false);
  });

  test("says why it could not go back, and how to do it by hand", async () => {
    const run = runUpdate({
      bunAfterUpdate: NEW_BUN,
      rewindFails: true,
      ...NO_ANSWER,
    });

    expect((await refusalOf(run.result)).hint).toBe(
      [
        "元のバージョンに戻す操作も失敗しました: チェックアウトを元のバージョンに戻せませんでした。",
        "サービスは、止めたままです。手で戻すときは、次を実行してください。",
        `  git -C ${ROOT} reset --keep ${sha(1)}`,
        `  ${ROOT} で、mise install と bun install --frozen-lockfile を実行する`,
        "  afktory service start",
      ].join("\n"),
    );
  });

  test("writes the original definition back before it gives the steps by hand", async () => {
    const run = runUpdate({
      bunAfterUpdate: NEW_BUN,
      rewindFails: true,
      ...NO_ANSWER,
    });
    await refusalOf(run.result);

    expect(run.memory.texts.get(UNIT)).toBe(installedPlist());
  });

  test("tells which CLI to use only when it cannot write the definition back", async () => {
    const run = runUpdate({
      bunAfterUpdate: NEW_BUN,
      rewindFails: true,
      restoreWriteFails: true,
      ...NO_ANSWER,
    });

    expect((await refusalOf(run.result)).hint).toBe(
      [
        "元のバージョンに戻す操作も失敗しました: チェックアウトを元のバージョンに戻せませんでした。",
        "サービスは、止めたままです。手で戻すときは、次を実行してください。",
        `  git -C ${ROOT} reset --keep ${sha(1)}`,
        `  ${ROOT} で、mise install と bun install --frozen-lockfile を実行する`,
        "  定義の Bun のパスを、元に戻せませんでした。次で、書き直してください。",
        `    ${ROOT}/bin/afktory service install`,
        "    サービスにしているチェックアウトの CLI で、最初に入れたときと同じ --database、--data-dir、--port を付けます。",
        "  afktory service start",
      ].join("\n"),
    );
  });

  test("does not tell to use install when the definition was never rewritten", async () => {
    const run = runUpdate({ rewindFails: true, ...NO_ANSWER });

    expect((await refusalOf(run.result)).hint).not.toContain("service install");
  });

  test.each([
    ["the work tree is left dirty", { rewindLeavesDirty: true }],
    ["HEAD does not move", { rewindKeepsHead: true }],
  ])(
    "does not take the checkout for restored when %s",
    async (_name, extra) => {
      const run = runUpdate({ ...NO_ANSWER, ...extra });

      expect((await refusalOf(run.result)).hint).toContain(
        "元のバージョンに戻す操作も失敗しました: チェックアウトを元のバージョンに戻した後の状態が、元と違います。",
      );
    },
  );

  test("gives the steps by hand when the checkout is not as it was", async () => {
    const run = runUpdate({ ...NO_ANSWER, rewindKeepsHead: true });

    expect((await refusalOf(run.result)).hint).toContain(
      `  git -C ${ROOT} reset --keep ${sha(1)}`,
    );
  });

  test("runs the git commands that move the checkout in a group of their own", async () => {
    const run = runUpdate({ ...NO_ANSWER });
    await refusalOf(run.result);

    expect(
      run.world.toolCalls
        .filter((call) => ["merge", "reset"].includes(call.command[3] ?? ""))
        .map((call) => [call.command[3], call.killGroup, call.timeoutMs]),
    ).toEqual([
      ["merge", true, 300_000],
      ["reset", true, 300_000],
    ]);
  });

  test("runs the git commands that move a detached checkout in a group of their own", async () => {
    const run = runUpdate({ ...NO_ANSWER, branch: undefined });
    await refusalOf(run.result);

    expect(
      run.world.toolCalls
        .filter((call) => call.command[3] === "checkout")
        .map((call) => call.killGroup),
    ).toEqual([true, true]);
  });

  test("does not run the reading git commands in a group of their own", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.world.toolCalls[0]?.killGroup).toBeUndefined();
  });

  test("shows a detached checkout out in the steps by hand", async () => {
    const run = runUpdate({
      branch: undefined,
      rewindFails: true,
      ...NO_ANSWER,
    });

    expect((await refusalOf(run.result)).hint).toContain(
      `  git -C ${ROOT} checkout --detach ${sha(1)}`,
    );
  });

  test("goes no further when the old server does not answer", async () => {
    const run = runUpdate({ ...NO_ANSWER });
    const error = await refusalOf(run.result);

    expect(error.hint).toContain(
      "元のバージョンに戻す操作も失敗しました: 元のバージョンのサーバーが時間内に応答しませんでした。",
    );
  });
});

describe("the log of the service", () => {
  test("is moved aside after the service stopped", async () => {
    const run = runUpdate({
      fakeOptions: {
        sizes: {
          "/Users/example/Library/Logs/afktory/server.log": 20 * 1024 * 1024,
        },
      },
    });
    await run.result;

    expect(run.events.indexOf("rotate")).toBeGreaterThan(
      run.events.indexOf("launchctl bootout"),
    );
  });
});
