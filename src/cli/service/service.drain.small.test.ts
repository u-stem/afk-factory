import { describe, expect, test } from "bun:test";

import type { ServerAnswer } from "@/cli/service/host";
import { refusalOf, rejection } from "@/cli/service/rejection.test-support";
import {
  FACTORY_BUSY,
  FACTORY_IDLE,
  FACTORY_WORKING,
  type FakeLaunchdState,
  installedPlist,
  type Operation,
  runOperation,
  TARGET,
  UNIT,
} from "@/cli/service/service.test-support";

// 実行はなく、確かめなどが動いているサーバーを、止める前に待つ道筋の確かめ。

const PRINT = `print ${TARGET}`;
const DISABLE = `disable ${TARGET}`;
const BOOTOUT = `bootout ${TARGET}`;
const RUNNING: Partial<FakeLaunchdState> = { loaded: true, running: true };
const NONE: ServerAnswer = { kind: "none" };
const TIMEOUT: ServerAnswer = { kind: "unknown", reason: "timeout" };
const WAITING_LINE = "サーバーの処理が終わるのを待っています（最長30秒）…";

// 動いているサービスを、止める。答えと、止めてもらった後の並びを決められる。
function stopping(
  options: Parameters<typeof runOperation>[1] = {},
  extra: Parameters<typeof runOperation>[2] = {},
) {
  return runOperation(
    "stop",
    {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_WORKING,
      ...options,
    },
    extra,
  );
}

describe("stopping the service while only a process of the server is working", () => {
  test("asks the server to hold new work for 60 seconds", async () => {
    const run = stopping({ afterHold: [FACTORY_IDLE] });
    await run.result;

    expect(run.holdRequests).toEqual([{ port: 23500, seconds: 60 }]);
  });

  test("says that it waits", async () => {
    const run = stopping({ afterHold: [FACTORY_IDLE] });
    await run.result;

    expect(run.out[0]).toBe(WAITING_LINE);
  });

  test("shows the wait as a step that it leaves as done", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING, FACTORY_IDLE] });
    await run.result;

    expect(run.steps).toEqual([
      {
        doing: "サーバーの処理が終わるのを待っています（最長30秒）",
        ended: "done",
        text: "処理が終わりました",
      },
      { doing: "サービスを止めています", ended: "clear", text: undefined },
    ]);
  });

  test("leaves nothing of the wait when it refuses", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING] });
    await refusalOf(run.result);

    expect(run.steps.map((step) => step.ended)).toEqual(["clear"]);
  });

  test("stops once the process has ended", async () => {
    const run = stopping({
      afterHold: [FACTORY_WORKING, FACTORY_WORKING, FACTORY_IDLE],
    });
    await run.result;

    expect(run.launchd.calls).toContain(DISABLE);
  });

  test("checks again every second while the process works", async () => {
    const run = stopping({
      afterHold: [FACTORY_WORKING, FACTORY_WORKING, FACTORY_IDLE],
    });
    await run.result;

    expect(run.sleeps).toEqual([1000, 1000]);
  });

  test("leaves the hold in place when it goes on to stop", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING, FACTORY_IDLE] });
    await run.result;

    expect(run.releases).toEqual([]);
  });

  test("holds before it stops", async () => {
    const run = stopping({ afterHold: [FACTORY_IDLE] });
    await run.result;

    expect(run.events.indexOf("hold server")).toBeLessThan(
      run.events.indexOf("launchctl disable"),
    );
  });

  test("goes on when the server has gone while it waits", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING, NONE] });
    await run.result;

    expect(run.launchd.calls).toContain(DISABLE);
  });

  test("refuses when the process works until the end of the wait", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING] });
    const error = await refusalOf(run.result);

    expect(error.message).toBe(
      "確かめや判断など、ファクトリーの処理が動いています。30秒待ちましたが、終わりませんでした。今止めると、その処理は途中で止まります。",
    );
  });

  test("waits for 30 seconds before it refuses", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING] });
    await refusalOf(run.result);

    expect(run.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(30_000);
  });

  test("releases the hold when it refuses after the wait", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING] });
    await refusalOf(run.result);

    expect(run.releases).toEqual([23500]);
  });

  test("tells how to go on when it refuses after the wait", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING] });
    const error = await refusalOf(run.result);

    expect(error.hint).toContain("--now");
  });

  test("touches nothing of launchd but the lookup when it refuses after the wait", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING] });
    await refusalOf(run.result);

    expect(run.launchd.calls).toEqual([PRINT]);
  });

  test("refuses at once when a run began while it waits", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING, FACTORY_BUSY] });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("実行が進行中です");
  });

  test("releases the hold when a run began while it waits", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING, FACTORY_BUSY] });
    await refusalOf(run.result);

    expect(run.releases).toEqual([23500]);
  });

  test("refuses when the server stops answering while it waits", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING, TIMEOUT] });
    const error = await refusalOf(run.result);

    expect(error.message).toContain("時間内に答えませんでした");
  });

  test("releases the hold when the server stops answering while it waits", async () => {
    const run = stopping({ afterHold: [FACTORY_WORKING, TIMEOUT] });
    await refusalOf(run.result);

    expect(run.releases).toEqual([23500]);
  });

  test("releases the hold when stopping fails after the wait", async () => {
    const run = stopping({
      afterHold: [FACTORY_IDLE],
      fail: { disable: { code: 1, stdout: "", stderr: "denied" } },
    });
    await rejection(run.result);

    expect(run.releases).toEqual([23500]);
  });
});

describe("stopping the service when the server cannot hold new work", () => {
  test.each([["unsupported" as const], ["failed" as const]])(
    "refuses at once with the old message when the answer to the hold is %s",
    async (holdResult) => {
      const run = stopping({ holdResult });
      const error = await refusalOf(run.result);

      expect(error.message).toBe(
        "確かめや判断など、ファクトリーの処理が動いています。今止めると、その処理は途中で止まります。",
      );
    },
  );

  test("does not wait when the server cannot hold new work", async () => {
    const run = stopping({ holdResult: "unsupported" });
    await refusalOf(run.result);

    expect(run.sleeps).toEqual([]);
  });

  test("releases nothing when the hold was not accepted", async () => {
    const run = stopping({ holdResult: "failed" });
    await refusalOf(run.result);

    expect(run.releases).toEqual([]);
  });
});

describe("stopping the service in the other cases", () => {
  test("refuses at once and does not hold while a run is in progress", async () => {
    const run = stopping({ server: FACTORY_BUSY });
    await refusalOf(run.result);

    expect(run.holdRequests).toEqual([]);
  });

  test("does not hold an idle server", async () => {
    const run = stopping({ server: FACTORY_IDLE });
    await run.result;

    expect(run.holdRequests).toEqual([]);
  });

  test("does not hold when --now is given", async () => {
    const run = stopping({}, { now: true });
    await run.result;

    expect(run.holdRequests).toEqual([]);
  });

  test("does not hold when nobody answers", async () => {
    const run = stopping({ server: NONE });
    await run.result;

    expect(run.holdRequests).toEqual([]);
  });
});

describe("the other operations that stop the server", () => {
  const OPERATIONS: readonly (readonly [Operation, string])[] = [
    ["restart", BOOTOUT],
    ["uninstall", BOOTOUT],
    ["install", BOOTOUT],
  ];

  test.each(OPERATIONS)(
    "%s waits for the process, and then goes on",
    async (operation, marker) => {
      const run = runOperation(operation, {
        launchd: RUNNING,
        texts: {
          [UNIT]: installedPlist(operation === "install" ? { LANG: "C" } : {}),
        },
        server: FACTORY_WORKING,
        afterHold: [FACTORY_WORKING, FACTORY_IDLE],
        portHeld: true,
      });
      await run.result;

      expect([run.holdRequests, run.launchd.calls]).toEqual([
        [{ port: 23500, seconds: 60 }],
        expect.arrayContaining([marker]),
      ]);
    },
  );

  test.each(OPERATIONS)(
    "%s refuses and releases the hold when the process works until the end of the wait",
    async (operation) => {
      const run = runOperation(operation, {
        launchd: RUNNING,
        texts: {
          [UNIT]: installedPlist(operation === "install" ? { LANG: "C" } : {}),
        },
        server: FACTORY_WORKING,
        afterHold: [FACTORY_WORKING],
        portHeld: true,
      });
      await refusalOf(run.result);

      expect(run.releases).toEqual([23500]);
    },
  );
});
