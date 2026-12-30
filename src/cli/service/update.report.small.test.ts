import { describe, expect, test } from "bun:test";

import { refusalOf } from "@/cli/service/rejection.test-support";
import { fakeSay } from "@/cli/service/service.test-support";
import { updateService } from "@/cli/service/update";
import {
  fakeUpdate,
  runUpdate,
  sha,
  short,
} from "@/cli/service/update.test-support";

// `afktory update --check --json`。サーバーの見張りが読む報告と、サービスの pid の確かめ。

// 偽の launchd が答える、サービスの pid。
const SERVICE_PID = 4242;

const JSON_CHECK = { check: true, json: true, serverPid: SERVICE_PID } as const;

describe("the json report", () => {
  test("reports a newer release that can be installed", async () => {
    const run = runUpdate({}, JSON_CHECK);
    await run.result;

    expect(JSON.parse(run.out.join("\n"))).toEqual({
      format: 1,
      service: { port: 23500 },
      head: { tag: "v1.0.0", commit: sha(1) },
      latest: { tag: "v1.1.0", commit: sha(2) },
      update: true,
      blocker: null,
    });
  });

  test("prints one line only, nothing before and nothing on the standard error", async () => {
    const run = runUpdate({ checkApp: "some-other-app" }, JSON_CHECK);
    await run.result;

    expect([run.out.length, run.notes]).toEqual([1, []]);
  });

  test("reports the checkout that already has the newest release", async () => {
    const run = runUpdate({ head: 2 }, JSON_CHECK);
    await run.result;

    expect(JSON.parse(run.out.join("\n"))).toMatchObject({
      head: { tag: "v1.1.0", commit: sha(2) },
      update: false,
      blocker: null,
    });
  });

  test("reports a checkout that is ahead of the newest release as no update", async () => {
    const run = runUpdate({ head: 3, history: [1, 2, 3] }, JSON_CHECK);
    await run.result;

    expect(JSON.parse(run.out.join("\n"))).toMatchObject({
      head: { tag: null, commit: sha(3) },
      update: false,
    });
  });

  test("reports a newer release that cannot be installed over changes", async () => {
    const run = runUpdate({ dirty: true }, JSON_CHECK);
    await run.result;

    expect(JSON.parse(run.out.join("\n"))).toMatchObject({
      update: true,
      blocker: "dirty",
    });
  });

  test("reports a newer release that cannot be installed over a commit of its own", async () => {
    const run = runUpdate({ head: 99 }, JSON_CHECK);
    await run.result;

    expect(JSON.parse(run.out.join("\n"))).toMatchObject({
      update: true,
      blocker: "diverged",
    });
  });

  test("does not check the pid without --server-pid", async () => {
    const run = runUpdate({}, { check: true, json: true });
    await run.result;

    expect(JSON.parse(run.out.join("\n"))).toMatchObject({
      service: { port: 23500 },
      update: true,
    });
  });

  test("does not change the checkout", async () => {
    const run = runUpdate({}, JSON_CHECK);
    await run.result;

    expect(run.world.state.head).toBe(sha(1));
  });

  test("only reads the state of the service", async () => {
    const run = runUpdate({}, JSON_CHECK);
    await run.result;

    expect(run.launchd.calls.every((call) => call.startsWith("print "))).toBe(
      true,
    );
  });

  test("does not probe the server", async () => {
    const run = runUpdate({}, JSON_CHECK);
    await run.result;

    expect(run.probes).toEqual([]);
  });

  test("does not take the lock of the service operations", async () => {
    const run = runUpdate({ lockHeld: true }, JSON_CHECK);
    await run.result;

    expect(run.out).toHaveLength(1);
  });
});

describe("a server that is not the service", () => {
  const NOT_SERVICE = {
    format: 1,
    service: null,
    head: null,
    latest: null,
    update: false,
    blocker: null,
  };

  test("is reported as not the service when the pid is another one", async () => {
    const run = runUpdate({}, { ...JSON_CHECK, serverPid: SERVICE_PID + 1 });
    await run.result;

    expect(JSON.parse(run.out.join("\n"))).toEqual(NOT_SERVICE);
  });

  test("calls no tool at all when the pid is another one", async () => {
    const run = runUpdate({}, { ...JSON_CHECK, serverPid: SERVICE_PID + 1 });
    await run.result;

    expect(run.world.calls).toEqual([]);
  });

  test("calls no tool at all when the service is not loaded", async () => {
    const run = runUpdate({ stopped: true }, JSON_CHECK);
    await run.result;

    expect([JSON.parse(run.out.join("\n")), run.world.calls]).toEqual([
      NOT_SERVICE,
      [],
    ]);
  });

  test("calls no tool at all when the pid of the service cannot be read", async () => {
    const run = runUpdate({ launchdState: { pid: 0 } }, JSON_CHECK);
    await run.result;

    expect([JSON.parse(run.out.join("\n")), run.world.calls]).toEqual([
      NOT_SERVICE,
      [],
    ]);
  });

  test("calls no tool at all when launchd does not answer", async () => {
    const fake = fakeUpdate();
    const said = fakeSay();
    const backend = fake.host.backend;
    if (backend === undefined) throw new Error("the fake host has a backend");
    await updateService(
      {
        host: {
          ...fake.host,
          backend: {
            ...backend,
            inspect: async () => {
              throw new Error("launchctl did not answer");
            },
          },
        },
        say: said.say,
      },
      { now: false, ...JSON_CHECK },
    );

    expect([JSON.parse(said.out.join("\n")), fake.world.calls]).toEqual([
      NOT_SERVICE,
      [],
    ]);
  });

  test("is reported as not the service where there is no service backend", async () => {
    const fake = fakeUpdate();
    const said = fakeSay();
    await updateService(
      { host: { ...fake.host, backend: undefined }, say: said.say },
      { now: false, ...JSON_CHECK },
    );

    expect([JSON.parse(said.out.join("\n")), fake.world.calls]).toEqual([
      NOT_SERVICE,
      [],
    ]);
  });
});

describe("a check that fails", () => {
  test("prints nothing and refuses when the fetch fails", async () => {
    const run = runUpdate({ fetchFails: true }, JSON_CHECK);
    const refusal = await refusalOf(run.result);

    expect([refusal.message, run.out]).toEqual([
      "origin から最新のバージョンを取得できませんでした。",
      [],
    ]);
  });

  test("prints nothing and refuses when gh fails", async () => {
    const run = runUpdate({ gh: "fails" }, JSON_CHECK);
    const refusal = await refusalOf(run.result);

    expect([refusal.message, run.out]).toEqual([
      "リリースの CI の結果を GitHub から確認できませんでした。",
      [],
    ]);
  });

  test("prints nothing and refuses when there is no release", async () => {
    const run = runUpdate({ tags: {} }, JSON_CHECK);
    const refusal = await refusalOf(run.result);

    expect([refusal.message, run.out]).toEqual([
      "リリースのタグが見つかりません。",
      [],
    ]);
  });

  test("refuses without fetching when origin is not on github.com", async () => {
    const run = runUpdate({ origin: "git@example.com:a/b.git" }, JSON_CHECK);
    await refusalOf(run.result);

    expect(run.world.calls.some((call) => call.includes(" fetch "))).toBe(
      false,
    );
  });

  test("refuses when the definition of the service is gone", async () => {
    const run = runUpdate({ notInstalled: true }, { check: true, json: true });

    expect((await refusalOf(run.result)).message).toBe(
      "サービスは、入っていません。",
    );
  });
});

describe("what the report does not change", () => {
  test("keeps the table of the check without --json", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.out).toEqual([
      "origin から、最新のリリースを取得します…",
      `チェックアウト  v1.0.0 (${short(1)})`,
      `サーバー        v1.0.0 (${short(1)})`,
      `最新のリリース  v1.1.0 (${short(2)})`,
      "更新があります。afktory update で、更新できます。",
    ]);
  });
});
