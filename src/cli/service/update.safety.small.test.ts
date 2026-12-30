import { describe, expect, test } from "bun:test";

import { refusalOf } from "@/cli/service/rejection.test-support";
import { FACTORY_BUSY, ROOT, TARGET } from "@/cli/service/service.test-support";
import {
  BACKUPS,
  LOCK,
  LOCK_DB,
  runUpdate,
  sha,
  short,
  WRONG_VERSION_AFTER_START,
} from "@/cli/service/update.test-support";

// 更新の安全のための確かめ。シグナル、止め方、戻した後の確かめ、鍵。

const OLD = `v1.0.0 (${short(1)})`;
const NO_ANSWER = { answerAfterStart: () => ({ kind: "none" as const }) };
const SIGNALS = ["SIGINT", "SIGHUP", "SIGTERM"] as const;

function listeners(): number[] {
  return SIGNALS.map((signal) => process.listenerCount(signal));
}

const before = listeners();

describe("a signal during the update", () => {
  test("stops the update at the next step", async () => {
    const run = runUpdate({ signalOnMise: true });

    expect((await refusalOf(run.result)).message).toBe(
      "更新に失敗しました: 中断の合図を受けたので、更新を止めました。",
    );
  });

  test("shows a stop by the signal as an interrupt, not as a failure of the tools", async () => {
    const run = runUpdate({ signalOnMerge: true });
    await refusalOf(run.result);

    expect(
      run.steps.find(
        (step) => step.doing === "ツールと依存をインストールしています",
      ),
    ).toEqual({
      doing: "ツールと依存をインストールしています",
      ended: "fail",
      text: "中断の合図を受けたので、止めました",
    });
  });

  test("goes back to the old version", async () => {
    const run = runUpdate({ signalOnMise: true });
    await refusalOf(run.result);

    expect([run.world.state.head, run.launchd.state.loaded]).toEqual([
      sha(1),
      true,
    ]);
  });

  test("tells that it goes on until the service is safe", async () => {
    const run = runUpdate({ signalOnMise: true });
    await refusalOf(run.result);

    expect(run.notes).toEqual([
      "中断の合図を受けました。サービスを安全な状態にするまで、続けます。",
    ]);
  });

  test("takes its listeners away after a failed update", async () => {
    const run = runUpdate({ signalOnMise: true });
    await refusalOf(run.result);

    expect(listeners()).toEqual(before);
  });

  test("takes its listeners away after a successful update", async () => {
    const run = runUpdate();
    await run.result;

    expect(listeners()).toEqual(before);
  });

  test("takes its listeners away after a refusal before the service stopped", async () => {
    const run = runUpdate({ server: FACTORY_BUSY });
    await refusalOf(run.result);

    expect(listeners()).toEqual(before);
  });
});

describe("what is printed before the drain", () => {
  test("does not say that it updates when a run in progress refuses it", async () => {
    const run = runUpdate({ server: FACTORY_BUSY });
    await refusalOf(run.result);

    expect(run.out.some((line) => line.startsWith("更新します"))).toBe(false);
  });
});

describe("leaving the service stopped", () => {
  test("disables it, so that it does not start at the next login", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
    });
    await refusalOf(run.result);

    expect(run.launchd.calls).toContain(`disable ${TARGET}`);
  });

  test("says that it could not stop the service, when migrations may have started", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
      fakeOptions: {
        fail: { disable: { code: 1, stdout: "", stderr: "busy" } },
      },
    });

    expect((await refusalOf(run.result)).hint).toContain(
      "サービスを止められませんでした。afktory service stop で、止めてください。",
    );
  });

  test("does not move the checkout under a service that it could not stop", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      fakeOptions: {
        fail: { disable: { code: 1, stdout: "", stderr: "busy" } },
      },
    });
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(2));
  });

  test("tells how to stop the service first, and the steps by hand", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      fakeOptions: {
        fail: { disable: { code: 1, stdout: "", stderr: "busy" } },
      },
    });

    expect((await refusalOf(run.result)).hint).toBe(
      [
        "元のバージョンに戻す操作も失敗しました: サービスを止められなかったので、チェックアウトを動かしていません。",
        "サービスを止められませんでした。先に afktory service stop で止めてから、手で戻してください。",
        `  git -C ${ROOT} reset --keep ${sha(1)}`,
        `  ${ROOT} で、mise install と bun install --frozen-lockfile を実行する`,
        "  afktory service start",
      ].join("\n"),
    );
  });
});

describe("a timeout while the new server is still starting", () => {
  const STARTING = { ...NO_ANSWER, backupOnNewStart: true };

  test("does not stop the service", async () => {
    const run = runUpdate(STARTING);
    await refusalOf(run.result);

    expect(
      run.launchd.calls.filter((call) => call.startsWith("bootout")),
    ).toEqual([`bootout ${TARGET}`]);
  });

  test("does not disable the service", async () => {
    const run = runUpdate(STARTING);
    await refusalOf(run.result);

    expect(run.launchd.calls).not.toContain(`disable ${TARGET}`);
  });

  test("leaves the service running, on the new code", async () => {
    const run = runUpdate(STARTING);
    await refusalOf(run.result);

    expect([run.launchd.state.running, run.world.state.head]).toEqual([
      true,
      sha(2),
    ]);
  });

  test("does not start the old version", async () => {
    const run = runUpdate(STARTING);
    await refusalOf(run.result);

    expect(run.starts).toHaveLength(1);
  });

  test("says that it is still starting, that the backup may be incomplete, and how to check", async () => {
    const run = runUpdate(STARTING);

    expect((await refusalOf(run.result)).hint).toBe(
      [
        "新しいサーバーは、まだ起動の途中です。マイグレーションを当てている途中と見られます。",
        "停止も、元に戻すこともしていません。更新後のバージョンは、まだ確認できていません。",
        `DB の退避: ${BACKUPS}/2026-12-19T00-00-01.db（起動が終わるまで、書いている途中のことがあります。完全とは限りません）`,
        "起動が終わったかは、次で確認してください。",
        "  afktory version（サーバーのバージョンが更新先になれば完了です）",
        "  afktory service status",
        "  afktory service logs",
      ].join("\n"),
    );
  });

  test("fails, because the version was not verified", async () => {
    const run = runUpdate(STARTING);

    expect((await refusalOf(run.result)).exitCode).toBe(1);
  });

  test("stops the service when it has started more than once", async () => {
    const run = runUpdate({ ...STARTING, launchdState: { runs: 2 } });
    await refusalOf(run.result);

    expect(run.launchd.calls).toContain(`disable ${TARGET}`);
  });

  test("does not mention the still starting server when it has started more than once", async () => {
    const run = runUpdate({ ...STARTING, launchdState: { runs: 2 } });

    expect((await refusalOf(run.result)).hint).not.toContain("起動の途中");
  });

  test("stops the service when more than one backup appeared", async () => {
    const run = runUpdate({ ...STARTING, secondBackupOnStart: true });
    await refusalOf(run.result);

    expect(run.launchd.calls).toContain(`disable ${TARGET}`);
  });

  test("goes back as before when no backup appeared", async () => {
    const run = runUpdate(NO_ANSWER);
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(1));
  });

  test("stops the service when launchd does not report it running", async () => {
    const run = runUpdate({
      ...STARTING,
      launchdState: { unreadable: true },
    });
    await refusalOf(run.result);

    expect(run.launchd.calls).toContain(`disable ${TARGET}`);
  });

  test("says that the backup may be incomplete when it stops the service", async () => {
    const run = runUpdate({
      ...STARTING,
      launchdState: { unreadable: true },
    });

    expect((await refusalOf(run.result)).hint).toContain(
      `マイグレーションの前の DB: ${BACKUPS}/2026-12-19T00-00-01.db（書いている途中で止めたので、完全とは限りません）`,
    );
  });

  test("stops the service when launchd cannot be asked", async () => {
    const run = runUpdate({
      ...STARTING,
      launchdState: { breakPrintAfterStart: true },
    });
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(2));
  });

  test("does not mention an incomplete backup when the failure is not a timeout", async () => {
    const run = runUpdate({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
    });

    expect((await refusalOf(run.result)).hint).not.toContain(
      "完全とは限りません",
    );
  });
});

describe("a backup that appears while the service is being stopped", () => {
  test("keeps the code, because the migration may have started", async () => {
    const run = runUpdate({ ...NO_ANSWER, backupOnStop: true });
    await refusalOf(run.result);

    expect(run.world.state.head).toBe(sha(2));
  });

  test("names the late backup, and that it may be incomplete", async () => {
    const run = runUpdate({ ...NO_ANSWER, backupOnStop: true });

    expect((await refusalOf(run.result)).hint).toBe(
      [
        "DB のマイグレーションが始まっていたので、元のバージョンには戻していません。",
        `マイグレーションの前の DB: ${BACKUPS}/2026-12-19T00-00-09-late.db（書いている途中で止めたので、完全とは限りません）`,
        "サービスは、止めたままです。",
        `元のバージョンに戻すときは、${ROOT}/docs/reference/data.md の「戻す」と、${ROOT}/docs/reference/upgrading.md の「古いバージョンに戻すとき」に従ってください。`,
        "原因を直して、新しいバージョンのまま起動するときは、afktory service start を実行してください。",
      ].join("\n"),
    );
  });

  test("does not start the old version", async () => {
    const run = runUpdate({ ...NO_ANSWER, backupOnStop: true });
    await refusalOf(run.result);

    expect(run.starts).toHaveLength(1);
  });
});

describe("the old server after a rollback", () => {
  const WRONG_THEN = (second: {
    tag: string | undefined;
    commit: string | undefined;
  }) => ({
    answerAfterStart: ({ index }: { index: number }) =>
      index === 1
        ? ({ kind: "none" } as const)
        : ({
            kind: "factory",
            running: false,
            inFlight: false,
            ...second,
          } as const),
  });

  test("waits as long as for the new server", async () => {
    const run = runUpdate(NO_ANSWER);
    await refusalOf(run.result);

    expect(run.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(
      240_000,
    );
  });

  test("is not taken for the old version when it names another commit", async () => {
    const run = runUpdate(WRONG_THEN({ tag: "v1.1.0", commit: short(2) }));

    expect((await refusalOf(run.result)).hint).toContain(
      `元のバージョンに戻す操作も失敗しました: 元のバージョンのサーバーが、違うバージョンを返しています。元のバージョン: ${OLD}、サーバー: v1.1.0 (${short(2)})`,
    );
  });

  test("is taken for the old version when it names the old commit", async () => {
    const run = runUpdate(WRONG_THEN({ tag: "v1.0.0", commit: short(1) }));

    expect((await refusalOf(run.result)).hint).toBe(
      `元のバージョン ${OLD} に戻しました。\nサービスは元のバージョンで動いています。`,
    );
  });

  test("is taken for the old version when it does not tell its commit", async () => {
    const run = runUpdate(WRONG_THEN({ tag: undefined, commit: undefined }));

    expect((await refusalOf(run.result)).hint).toBe(
      `元のバージョン ${OLD} に戻しました。\nサービスは元のバージョンで動いています。`,
    );
  });
});

describe("the lock of the update", () => {
  test("is taken with the pid and the name of the operation", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.memory.lockLog).toContain(`write ${LOCK} 4321 update`);
  });

  test("is let go after a successful update", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("is let go after a failed update", async () => {
    const run = runUpdate({ miseFailsOn: [1] });
    await refusalOf(run.result);

    expect(run.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("is let go after a refusal", async () => {
    const run = runUpdate({ dirty: true });
    await refusalOf(run.result);

    expect(run.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("leaves no file of the owner behind", async () => {
    const run = runUpdate();
    await run.result;

    expect(run.memory.texts.has(LOCK)).toBe(false);
  });

  test("is taken even when the checkout is already the newest", async () => {
    const run = runUpdate({ head: 2 });
    await run.result;

    expect(run.memory.lockLog).toContain(`lock ${LOCK_DB}`);
  });

  test("is taken before the definition is read", async () => {
    const run = runUpdate({
      notInstalled: true,
      lockHeld: true,
      lock: "777 install\n",
      fakeOptions: { alivePids: [777] },
    });

    expect((await refusalOf(run.result)).message).toBe(
      "ほかの CLI の操作（install）が、サービスを変えています（pid 777）。",
    );
  });

  test("is not taken by --check even while another operation holds it", async () => {
    const run = runUpdate({ lockHeld: true }, { check: true });
    await run.result;

    expect(run.out.at(-1)).toContain("更新があります");
  });

  test("is not taken by --check", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.memory.lockLog).toEqual([]);
  });

  test("refuses an update while another operation holds it", async () => {
    const run = runUpdate({
      lockHeld: true,
      lock: "777 update\n",
      fakeOptions: { alivePids: [777] },
    });

    expect((await refusalOf(run.result)).message).toBe(
      "ほかの CLI の操作（update）が、サービスを変えています（pid 777）。",
    );
  });

  test("asks to wait for the other operation", async () => {
    const run = runUpdate({ lockHeld: true });

    expect((await refusalOf(run.result)).hint).toBe(
      "終わるのを待ってから、もう一度実行してください。",
    );
  });

  test("changes nothing while another operation holds it", async () => {
    const run = runUpdate({ lockHeld: true });
    await refusalOf(run.result);

    expect(
      run.launchd.calls.filter((call) => call.startsWith("bootout")),
    ).toEqual([]);
  });

  test("ignores the file of an owner that is gone", async () => {
    const run = runUpdate({ lock: "777 update\n" });
    await run.result;

    expect(run.out.at(-1)).toBe(`更新しました: ${OLD} → v1.1.0 (${short(2)})`);
  });
});
