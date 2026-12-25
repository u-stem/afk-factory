import { describe, expect, test } from "bun:test";

import { createFactoryHold } from "@/server/application/factory-hold";
import type { UpdateStart } from "@/server/application/ports/update-starter";
import { createUpdateRun } from "@/server/application/update-run";
import {
  AUTO_GIVE_UP_PAUSE_MS,
  AUTO_REFUSED_RETRY_LIMIT,
  AUTO_REFUSED_RETRY_MS,
  AUTO_WAIT_MS,
  UPDATE_RECORD_WAIT_MS,
  UPDATE_STALL_MS,
  type UpdateRecord,
} from "@/server/domain/update-run";
import type { UpdateStatus } from "@/server/domain/update-status";

const OLD = "ab".repeat(20);
const NEW = "cd".repeat(20);
const START = Date.parse("2026-12-19T12:00:00.000Z");

const AVAILABLE: UpdateStatus = {
  kind: "available",
  tag: "v0.22.0",
  blocker: null,
};

function recordOf(
  nowMs: number,
  overrides: Partial<UpdateRecord> = {},
): UpdateRecord {
  return {
    phase: "tools",
    outcome: null,
    from: { tag: "v0.21.0", commit: OLD },
    to: { tag: "v0.22.0", commit: NEW },
    message: null,
    startedAtMs: nowMs,
    updatedAtMs: nowMs,
    ...overrides,
  };
}

// 時計と、止める印と、見張りと、更新を始める口を、手で動かせるようにした世界。
function world(
  options: {
    status?: UpdateStatus;
    starter?: "none" | "ok" | UpdateStart;
    busy?: boolean;
    stopped?: boolean;
    autoUpdate?: boolean;
    lastTag?: string | null;
    // 更新先を残す口が、投げる。
    rememberFails?: boolean;
    // 残した更新先を読む口が、投げる。
    readFails?: boolean;
    // 自動の更新の間に空ける時間。
    intervalHours?: number;
    // 前の更新が終わった時刻。
    lastEndedAtMs?: number | null;
    // サーバーが起動した時刻。
    serverStartedAtMs?: number;
  } = {},
) {
  let nowMs = START;
  const clock = { now: () => new Date(nowMs) };
  const hold = createFactoryHold({ clock });
  let status: UpdateStatus = options.status ?? AVAILABLE;
  let record: UpdateRecord | undefined;
  // 次の記録の読み出しを、解くまで待たせる。
  let releaseRead: (() => void) | undefined;
  let blockNextRead = false;
  let busy = options.busy ?? false;
  let stopped = options.stopped ?? false;
  let autoUpdate = options.autoUpdate ?? false;
  let intervalHours = options.intervalHours ?? 0;
  let lastEndedAtMs = options.lastEndedAtMs ?? null;
  // 更新を始めた版の記憶。サーバーを起こし直しても残るので、`restart` でも消さない。
  let lastTag: string | null = options.lastTag ?? null;
  const errors: unknown[] = [];
  const counted: unknown[] = [];
  const logs: string[] = [];
  let readFails = options.readFails ?? false;
  const calls = { start: 0, mayStart: 0, recheck: 0, reads: 0 };
  let startResult: UpdateStart =
    typeof options.starter === "object" ? options.starter : { ok: true };
  // 更新を始める口が答えるまで、止められる。
  let release: (() => void) | undefined;
  let blockStart = false;
  const run = createUpdateRun({
    countError: (error) => {
      counted.push(error);
    },
    updates: {
      status: () => status,
      recheck: () => {
        calls.recheck += 1;
      },
    },
    records: {
      read: async () => {
        calls.reads += 1;
        if (blockNextRead) {
          blockNextRead = false;
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
        }
        return record;
      },
    },
    starter:
      options.starter === "none"
        ? undefined
        : {
            start: async () => {
              calls.start += 1;
              if (blockStart) {
                await new Promise<void>((resolve) => {
                  release = resolve;
                });
              }
              return startResult;
            },
          },
    hold,
    busy: () => busy,
    autoUpdate: () => autoUpdate,
    autoUpdateIntervalHours: () => intervalHours,
    lastUpdate: { endedAtMs: () => lastEndedAtMs },
    starts: {
      lastTag: () => {
        if (readFails) throw new Error("cannot read");
        return lastTag;
      },
      remember: (tag) => {
        if (options.rememberFails) throw new Error("cannot write");
        lastTag = tag;
      },
    },
    onError: (error) => {
      errors.push(error);
    },
    log: (message) => {
      logs.push(message);
    },
    clock,
    server: {
      commit: OLD,
      startedAtMs: options.serverStartedAtMs ?? START - 60 * 60 * 1000,
    },
    onMayStart: () => {
      calls.mayStart += 1;
    },
    isStopped: () => stopped,
  });
  return {
    run,
    errors,
    counted,
    logs,
    setReadFails: (next: boolean) => {
      readFails = next;
    },
    lastTag: () => lastTag,
    setAutoUpdate: (next: boolean) => {
      autoUpdate = next;
    },
    setIntervalHours: (next: number) => {
      intervalHours = next;
    },
    setLastEndedAtMs: (next: number | null) => {
      lastEndedAtMs = next;
    },
    hold,
    calls,
    advance: (ms: number) => {
      nowMs += ms;
    },
    now: () => nowMs,
    setStatus: (next: UpdateStatus) => {
      status = next;
    },
    setRecord: (next: UpdateRecord | undefined) => {
      record = next;
    },
    setBusy: (next: boolean) => {
      busy = next;
    },
    setStopped: (next: boolean) => {
      stopped = next;
    },
    setStartResult: (next: UpdateStart) => {
      startResult = next;
    },
    blockNextRead: () => {
      blockNextRead = true;
    },
    unblockRead: () => {
      releaseRead?.();
    },
    blockStart: () => {
      blockStart = true;
    },
    unblockStart: () => {
      release?.();
    },
  };
}

describe("reserving an update", () => {
  test("is waiting, and holds new work, when a new release can be installed", async () => {
    const w = world();

    const result = await w.run.reserve();

    expect([result, w.hold.active()]).toEqual([
      { ok: true, view: { kind: "waiting", tag: "v0.22.0" } },
      true,
    ]);
  });

  test("asks the start of work to look at the hold", async () => {
    const w = world();

    await w.run.reserve();

    expect(w.calls.mayStart).toBe(1);
  });

  test.each<[string, UpdateStatus]>([
    ["checking", { kind: "checking" }],
    ["current", { kind: "current" }],
    ["unknown", { kind: "unknown" }],
    ["not-service", { kind: "not-service" }],
    ["restart-needed", { kind: "restart-needed", tag: "v0.22.0", commit: NEW }],
    [
      "a release that cannot be installed",
      { kind: "available", tag: "v0.22.0", blocker: "dirty" },
    ],
  ])("is refused for %s, and holds nothing", async (_name, status) => {
    const w = world({ status });

    const result = await w.run.reserve();

    expect([result, w.hold.active()]).toEqual([
      { ok: false, reason: "not_updatable" },
      false,
    ]);
  });

  test("is refused when there is nothing that can start the update", async () => {
    const w = world({ starter: "none" });

    expect(await w.run.reserve()).toEqual({
      ok: false,
      reason: "not_updatable",
    });
  });

  test("gives the same answer to a second press, and holds once", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    const second = await w.run.reserve();

    expect([second, w.calls.mayStart]).toEqual([
      { ok: true, view: { kind: "waiting", tag: "v0.22.0" } },
      1,
    ]);
  });

  test("gives the same answer to a press after the update started", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();

    expect(await w.run.reserve()).toMatchObject({
      ok: true,
      view: { kind: "updating" },
    });
  });

  test("starts only one update for two presses that overlap", async () => {
    const w = world();

    await Promise.all([w.run.reserve(), w.run.reserve()]);
    await w.run.tick();

    expect(w.calls.start).toBe(1);
  });

  test("is refused while an update that this server did not start is running", async () => {
    const w = world();
    w.setRecord(recordOf(w.now(), { phase: "hold" }));

    expect(await w.run.reserve()).toEqual({
      ok: false,
      reason: "not_updatable",
    });
  });

  test("is accepted again after a failed update that can be tried again", async () => {
    const w = world();
    w.setRecord(
      recordOf(w.now(), { outcome: "rolled-back", phase: "rollback" }),
    );

    expect((await w.run.reserve()).ok).toBe(true);
  });

  test("is refused after a failed update when no new release can be installed", async () => {
    const w = world({ status: { kind: "current" } });
    w.setRecord(
      recordOf(w.now(), { outcome: "rolled-back", phase: "rollback" }),
    );

    expect((await w.run.reserve()).ok).toBe(false);
  });
});

describe("waiting for the work to end", () => {
  test("does not start the update while work is running, and keeps the hold", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    w.advance(20_000);
    await w.run.tick();

    expect([w.calls.start, w.hold.active()]).toEqual([0, true]);
  });

  test("extends the hold at every check, so that it outlasts a long wait", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    for (let minute = 0; minute < 120; minute += 1) {
      w.advance(5_000);
      await w.run.tick();
    }

    expect(w.hold.active()).toBe(true);
  });

  test("does not ask the start of work to look again at every check", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    await w.run.tick();
    await w.run.tick();

    expect(w.calls.mayStart).toBe(1);
  });

  test("starts the update at the check after the work ended", async () => {
    const w = world({ busy: true });
    await w.run.reserve();
    await w.run.tick();

    w.setBusy(false);
    await w.run.tick();

    expect(w.calls.start).toBe(1);
  });

  test("shows the update as started at once, without a wait in between, when no work is running", async () => {
    const w = world();
    await w.run.reserve();

    expect(await w.run.view()).toEqual({ kind: "updating", tag: "v0.22.0" });
  });

  test("shows a wait while work is running", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    expect(await w.run.view()).toEqual({ kind: "waiting", tag: "v0.22.0" });
  });

  test("goes back to a wait when work starts after the update was shown as started", async () => {
    const w = world();
    await w.run.reserve();
    w.setBusy(true);

    expect((await w.run.view()).kind).toBe("waiting");
  });

  test("is updating when the update started, before the record appears", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();

    expect(await w.run.view()).toEqual({ kind: "updating", tag: "v0.22.0" });
  });

  test("is cancelled by the person: nothing starts, and the hold is gone", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    const cancelled = w.run.cancel();
    w.setBusy(false);
    await w.run.tick();

    expect([
      cancelled,
      w.calls.start,
      w.hold.active(),
      await w.run.view(),
    ]).toEqual([{ ok: true }, 0, false, { ...AVAILABLE, automatic: false }]);
  });

  test("lets the start of work look again when it is cancelled", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    w.run.cancel();

    expect(w.calls.mayStart).toBe(2);
  });

  test("does not lift a longer hold that the terminal placed after the reservation", async () => {
    const w = world({ busy: true });
    await w.run.reserve();
    w.hold.set(600);

    w.run.cancel();

    expect(w.hold.active()).toBe(true);
  });

  test("does not shorten a longer hold that is there when it extends", async () => {
    const w = world({ busy: true });
    await w.run.reserve();
    const longer = w.hold.set(600);

    w.advance(5_000);
    await w.run.tick();

    expect(w.hold.untilMs()).toBe(longer);
  });

  test("does not lift the hold of the terminal that was there before the reservation", async () => {
    const w = world({ busy: true });
    w.hold.set(600);
    await w.run.reserve();

    w.run.cancel();

    expect(w.hold.active()).toBe(true);
  });

  test("takes over a hold of the terminal when it runs out before the update ends", async () => {
    const w = world({ busy: true });
    await w.run.reserve();
    w.hold.set(60);

    w.advance(40_000);
    await w.run.tick();
    w.run.cancel();

    expect(w.hold.active()).toBe(false);
  });

  test("is cancelled twice without trouble", async () => {
    const w = world({ busy: true });
    await w.run.reserve();
    w.run.cancel();

    expect(w.run.cancel()).toEqual({ ok: true });
  });

  test("is cancelled without a reservation without trouble, and leaves another hold alone", () => {
    const w = world();
    w.hold.set(60);

    expect([w.run.cancel(), w.hold.active()]).toEqual([{ ok: true }, true]);
  });

  test("is dropped when the new release is gone, and the hold is released", async () => {
    const w = world({ busy: true });
    await w.run.reserve();

    w.setStatus({ kind: "current" });
    await w.run.tick();

    expect([w.hold.active(), await w.run.view()]).toEqual([
      false,
      { kind: "current" },
    ]);
  });

  test("does nothing after the server was stopped", async () => {
    const w = world({ busy: true });
    await w.run.reserve();
    w.setStopped(true);
    w.setBusy(false);

    await w.run.tick();

    expect(w.calls.start).toBe(0);
  });
});

describe("starting the update", () => {
  test("cannot be cancelled once it started", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();

    expect([w.run.cancel(), w.hold.active()]).toEqual([
      { ok: false, reason: "update_started" },
      true,
    ]);
  });

  test("cannot be cancelled while the start is being registered", async () => {
    const w = world();
    w.blockStart();
    await w.run.reserve();
    const ticking = w.run.tick();

    const cancelled = w.run.cancel();
    w.unblockStart();
    await ticking;

    expect(cancelled).toEqual({ ok: false, reason: "update_started" });
  });

  test("is a failure, and the hold is released, when it could not start", async () => {
    const w = world({
      starter: { ok: false, message: "更新は、すでに動いています。" },
    });
    await w.run.reserve();

    await w.run.tick();

    expect([w.hold.active(), await w.run.view()]).toEqual([
      false,
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: "更新は、すでに動いています。",
        retry: { tag: "v0.22.0" },
      },
    ]);
  });

  test("lets the start of work look again when it could not start", async () => {
    const w = world({ starter: { ok: false, message: "no" } });
    await w.run.reserve();

    await w.run.tick();

    expect(w.calls.mayStart).toBe(2);
  });

  test("can be tried again after it could not start", async () => {
    const w = world({ starter: { ok: false, message: "no" } });
    await w.run.reserve();
    await w.run.tick();

    w.setStartResult({ ok: true });
    await w.run.reserve();
    await w.run.tick();

    expect(await w.run.view()).toEqual({ kind: "updating", tag: "v0.22.0" });
  });

  test("keeps the hold while the update runs, as long as the record moves", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();

    for (let step = 0; step < 20; step += 1) {
      w.advance(20_000);
      w.setRecord(recordOf(w.now() - 20_000, { updatedAtMs: w.now() }));
      await w.run.tick();
    }

    expect(w.hold.active()).toBe(true);
  });

  test("releases the hold when the record does not appear in time", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();

    w.advance(UPDATE_RECORD_WAIT_MS);
    await w.run.tick();

    expect([w.hold.active(), (await w.run.view()).kind]).toEqual([
      false,
      "failed",
    ]);
  });

  test("releases the hold when the record says the update failed", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.advance(30_000);
    w.setRecord(
      recordOf(w.now() - 20_000, {
        outcome: "refused",
        phase: "hold",
        message: "実行が進行中です。",
      }),
    );

    await w.run.tick();

    expect([w.hold.active(), await w.run.view()]).toMatchObject([
      false,
      { kind: "failed", outcome: "refused", message: "実行が進行中です。" },
    ]);
  });

  test("releases the hold when the update is lost in the middle", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.setRecord(recordOf(w.now()));
    await w.run.tick();

    w.advance(UPDATE_STALL_MS);
    await w.run.tick();

    expect([w.hold.active(), await w.run.view()]).toMatchObject([
      false,
      { kind: "failed", outcome: "unconfirmed" },
    ]);
  });

  test("releases the hold only once, so that another hold is left alone", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.advance(UPDATE_RECORD_WAIT_MS);
    await w.run.tick();

    w.hold.set(60);
    await w.run.tick();

    expect(w.hold.active()).toBe(true);
  });

  test("goes back to holding when a lost update writes its record again", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.advance(UPDATE_RECORD_WAIT_MS);
    await w.run.tick();

    w.setRecord(recordOf(w.now(), { phase: "tools" }));
    await w.run.tick();

    expect([w.hold.active(), (await w.run.view()).kind]).toEqual([
      true,
      "updating",
    ]);
  });

  test("releases a hold that was placed again by a late record, when that record ends", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.advance(UPDATE_RECORD_WAIT_MS);
    await w.run.tick();
    w.setRecord(recordOf(w.now(), { phase: "tools" }));
    await w.run.tick();

    w.advance(1_000);
    w.setRecord(
      recordOf(w.now() - 1_000, { outcome: "rolled-back", phase: "rollback" }),
    );
    await w.run.tick();

    expect(w.hold.active()).toBe(false);
  });

  test("asks the watch to check again once, when the update ended without a failure", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "current" }));

    await w.run.tick();
    await w.run.tick();

    expect(w.calls.recheck).toBe(1);
  });

  test("does not ask the watch to check again for a failure", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "rolled-back" }));

    await w.run.tick();

    expect(w.calls.recheck).toBe(0);
  });

  test("leaves a new reservation alone when it was made while the record was being read", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.setBusy(true);
    w.setRecord(recordOf(w.now() + 1, { outcome: "rolled-back" }));
    w.blockNextRead();
    const ticking = w.run.tick();

    await w.run.reserve();
    w.unblockRead();
    await ticking;

    expect((await w.run.view()).kind).toBe("waiting");
  });

  test("does not take the record of an older update as its own", async () => {
    const w = world();
    w.setRecord(recordOf(w.now() - 60_000, { outcome: "rolled-back" }));
    await w.run.reserve();
    await w.run.tick();

    expect((await w.run.view()).kind).toBe("updating");
  });
});

describe("a press after a failure", () => {
  test("starts the next update from the beginning, and asks the watch again", async () => {
    const w = world();
    await w.run.reserve();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "current" }));
    await w.run.tick();

    w.advance(60_000);
    await w.run.reserve();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "current" }));
    await w.run.tick();

    expect(w.calls.recheck).toBe(2);
  });
});

describe("the state of an update that the server did not start", () => {
  test("shows the update in progress that began from this version", async () => {
    const w = world();
    w.setRecord(recordOf(w.now(), { phase: "hold" }));

    expect(await w.run.view()).toEqual({ kind: "updating", tag: "v0.22.0" });
  });

  test("does not hold, and does not start anything, at the checks", async () => {
    const w = world();
    w.setRecord(recordOf(w.now(), { phase: "hold" }));

    await w.run.tick();

    expect([w.hold.active(), w.calls.start]).toEqual([false, 0]);
  });

  test("shows the watch when there is no record", async () => {
    expect(await world().run.view()).toEqual({ ...AVAILABLE, automatic: true });
  });
});

const NEWER: UpdateStatus = {
  kind: "available",
  tag: "v0.23.0",
  blocker: null,
};

describe("reserving an automatic update", () => {
  test("holds new work, and waits for the check, when the setting is on", () => {
    const w = world({ autoUpdate: true });

    const reserved = w.run.reserveAutomatic();

    expect([reserved, w.hold.active()]).toEqual([true, true]);
  });

  test("shows the wait as the same state as a press", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    expect(await w.run.view()).toEqual({ kind: "waiting", tag: "v0.22.0" });
  });

  test("does nothing when the setting is off", () => {
    const w = world({ autoUpdate: false });

    expect([w.run.reserveAutomatic(), w.hold.active()]).toEqual([false, false]);
  });

  test("does nothing when nothing can start the update", () => {
    const w = world({ autoUpdate: true, starter: "none" });

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("does nothing while the server is stopping", () => {
    const w = world({ autoUpdate: true, stopped: true });

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test.each<[string, UpdateStatus]>([
    ["checking", { kind: "checking" }],
    ["current", { kind: "current" }],
    ["unknown", { kind: "unknown" }],
    ["not-service", { kind: "not-service" }],
    ["restart-needed", { kind: "restart-needed", tag: "v0.22.0", commit: NEW }],
    [
      "a release that cannot be installed",
      { kind: "available", tag: "v0.22.0", blocker: "diverged" },
    ],
  ])("does nothing for %s", (_name, status) => {
    const w = world({ autoUpdate: true, status });

    expect([w.run.reserveAutomatic(), w.hold.active()]).toEqual([false, false]);
  });

  test("does nothing while a person has an update reserved", async () => {
    const w = world({ autoUpdate: true, busy: true });
    await w.run.reserve();

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("does nothing while an update that it started is running", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("starts the update at the next check, and remembers the release before it starts", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();

    await w.run.tick();

    expect([w.calls.start, w.lastTag()]).toEqual([1, "v0.22.0"]);
  });

  test("does not start the update while a process is running, and keeps the hold", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    w.advance(20_000);
    await w.run.tick();

    expect([w.calls.start, w.hold.active()]).toEqual([0, true]);
  });

  test("starts the update at the check after the process ended", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    await w.run.tick();

    w.setBusy(false);
    await w.run.tick();

    expect(w.calls.start).toBe(1);
  });
});

describe("asking whether an automatic update could be reserved", () => {
  test("says yes when the setting is on and a release can be installed", () => {
    const w = world({ autoUpdate: true });

    expect(w.run.canReserveAutomatic()).toBe(true);
  });

  test("holds nothing when it says yes", () => {
    const w = world({ autoUpdate: true });
    w.run.canReserveAutomatic();

    expect(w.hold.active()).toBe(false);
  });

  test("leaves the reservation to the next call", () => {
    const w = world({ autoUpdate: true });
    w.run.canReserveAutomatic();

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("says no when the setting is off", () => {
    const w = world({ autoUpdate: false });

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("says no when nothing can start the update", () => {
    const w = world({ autoUpdate: true, starter: "none" });

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("says no while the server is stopping", () => {
    const w = world({ autoUpdate: true, stopped: true });

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("says no when no release is waiting", () => {
    const w = world({ autoUpdate: true, status: { kind: "current" } });

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("says no while an update is reserved", () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("says no for the release that was already started", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("says no while the wait after a refusal is not over", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "refused", phase: "fetch" }));
    await w.run.tick();

    w.advance(AUTO_REFUSED_RETRY_MS - 1);

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("says yes after the wait after a refusal", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "refused", phase: "fetch" }));
    await w.run.tick();

    w.advance(AUTO_REFUSED_RETRY_MS);

    expect(w.run.canReserveAutomatic()).toBe(true);
  });

  test("does not use up the one retry after a refusal", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "refused", phase: "fetch" }));
    await w.run.tick();
    w.advance(AUTO_REFUSED_RETRY_MS);
    w.run.canReserveAutomatic();

    expect(w.run.reserveAutomatic()).toBe(true);
  });
});

describe("giving up an automatic reservation", () => {
  test("lets new work start again once the wait passed the limit", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    w.advance(AUTO_WAIT_MS);
    await w.run.tick();

    expect([w.calls.start, w.hold.active()]).toEqual([0, false]);
  });

  test("keeps the hold just before the limit", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    w.advance(AUTO_WAIT_MS - 1);
    await w.run.tick();

    expect(w.hold.active()).toBe(true);
  });

  test("does not reserve again before the pause is over", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    w.advance(AUTO_WAIT_MS);
    await w.run.tick();

    w.advance(AUTO_GIVE_UP_PAUSE_MS - 1);

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("reserves again when the pause is over", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    w.advance(AUTO_WAIT_MS);
    await w.run.tick();

    w.advance(AUTO_GIVE_UP_PAUSE_MS);

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("does not reserve a newer release before the pause is over", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    w.advance(AUTO_WAIT_MS);
    await w.run.tick();
    w.setStatus(NEWER);

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("lets the hold go when the clock went back during the wait", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    w.advance(-60_000);
    await w.run.tick();

    expect(w.hold.active()).toBe(false);
  });

  test("lets a person press the update after it gave up", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    w.advance(AUTO_WAIT_MS);
    await w.run.tick();

    expect((await w.run.reserve()).ok).toBe(true);
  });
});

describe("switching the automatic update off", () => {
  test("drops a reservation that it made, and lets new work start", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    w.setAutoUpdate(false);
    await w.run.tick();

    expect([w.calls.start, w.hold.active(), w.calls.mayStart]).toEqual([
      0,
      false,
      1,
    ]);
  });

  test("tries the release again when it is switched back on", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    w.setAutoUpdate(false);
    await w.run.tick();

    w.setAutoUpdate(true);

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("keeps a reservation that a person made", async () => {
    const w = world({ autoUpdate: false, busy: true });
    await w.run.reserve();

    await w.run.tick();

    expect(w.hold.active()).toBe(true);
  });

  test("keeps a reservation that a person took over", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    await w.run.reserve();

    w.setAutoUpdate(false);
    await w.run.tick();

    expect(w.hold.active()).toBe(true);
  });

  test("leaves an update that has started", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();

    w.setAutoUpdate(false);
    await w.run.tick();

    expect([w.hold.active(), (await w.run.view()).kind]).toEqual([
      true,
      "updating",
    ]);
  });
});

describe("cancelling an automatic reservation", () => {
  test("lets a person cancel it, and does not start it again", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();

    const cancelled = w.run.cancel();

    expect([cancelled, w.hold.active(), w.run.reserveAutomatic()]).toEqual([
      { ok: true },
      false,
      false,
    ]);
  });

  test("does not start it again after a reservation of a person was cancelled", async () => {
    const w = world({ autoUpdate: true, busy: true });
    await w.run.reserve();
    w.run.cancel();

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("starts a newer release after a person cancelled", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    w.run.cancel();
    w.setStatus(NEWER);

    expect(w.run.reserveAutomatic()).toBe(true);
  });
});

describe("the memory of the release that was started", () => {
  test("does not start the same release again after the server was restarted", () => {
    const w = world({ autoUpdate: true, lastTag: "v0.22.0" });

    expect([w.run.reserveAutomatic(), w.hold.active()]).toEqual([false, false]);
  });

  test("does not start the same release again when the record cannot be read", async () => {
    const w = world({ autoUpdate: true, lastTag: "v0.22.0" });
    w.setRecord(undefined);

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("starts a release that is newer than the one that was started", () => {
    const w = world({
      autoUpdate: true,
      lastTag: "v0.22.0",
      status: NEWER,
    });

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("does not start the release that a person started", async () => {
    const w = world({ autoUpdate: true });
    await w.run.reserve();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "rolled-back" }));
    await w.run.tick();

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("does not start anything when it cannot read the memory, and says why", () => {
    const w = world({ autoUpdate: true, readFails: true });

    expect([
      w.run.reserveAutomatic(),
      w.hold.active(),
      w.errors.length,
    ]).toEqual([false, false, 1]);
  });

  test("does not start an automatic update when it cannot write the memory", async () => {
    const w = world({ autoUpdate: true, rememberFails: true });
    w.run.reserveAutomatic();

    await w.run.tick();

    expect([w.calls.start, w.hold.active(), w.errors.length]).toEqual([
      0,
      false,
      1,
    ]);
  });

  test("does not try again the release that it could not write down", async () => {
    const w = world({ autoUpdate: true, rememberFails: true });
    w.run.reserveAutomatic();
    await w.run.tick();

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("starts an update that a person pressed even when it cannot write the memory", async () => {
    const w = world({ rememberFails: true });
    await w.run.reserve();

    await w.run.tick();

    expect([w.calls.start, w.errors.length]).toEqual([1, 1]);
  });
});

describe("a failure before a record exists", () => {
  test("lets new work start again, and does not try the release again, when the start was refused", async () => {
    const w = world({
      autoUpdate: true,
      starter: { ok: false, message: "not the service" },
    });
    w.run.reserveAutomatic();

    await w.run.tick();

    expect([w.hold.active(), w.run.reserveAutomatic()]).toEqual([false, false]);
  });

  test("does not try the release again when no record appears", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();

    w.advance(UPDATE_RECORD_WAIT_MS);
    await w.run.tick();

    expect([w.hold.active(), w.run.reserveAutomatic()]).toEqual([false, false]);
  });

  test("does not try the release again when it failed and the server came back", async () => {
    const first = world({ autoUpdate: true });
    first.run.reserveAutomatic();
    await first.run.tick();
    first.setRecord(recordOf(first.now() + 1, { outcome: "rolled-back" }));
    await first.run.tick();

    // 起こし直したサーバーは、メモリが空で、記録も読めない。残したタグだけが、手がかりである。
    const second = world({ autoUpdate: true, lastTag: first.lastTag() });

    expect(second.run.reserveAutomatic()).toBe(false);
  });
});

describe("an automatic update that was refused", () => {
  async function refusedWorld(to: UpdateRecord["to"] = recordOf(0).to) {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(
      recordOf(w.now() + 1, { outcome: "refused", phase: "fetch", to }),
    );
    await w.run.tick();
    return w;
  }

  test("is not tried again at once", async () => {
    const w = await refusedWorld();

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("is tried again after the wait", async () => {
    const w = await refusedWorld();

    w.advance(AUTO_REFUSED_RETRY_MS);

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("is not tried again before the wait is over", async () => {
    const w = await refusedWorld();

    w.advance(AUTO_REFUSED_RETRY_MS - 1);

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("is not tried again when the clock went back", async () => {
    const w = await refusedWorld();

    w.advance(-AUTO_REFUSED_RETRY_MS);

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("is tried only once for one refusal", async () => {
    const w = await refusedWorld();
    w.advance(AUTO_REFUSED_RETRY_MS);
    w.run.reserveAutomatic();
    w.run.cancel();

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("is tried again a limited number of times", async () => {
    const w = world({ autoUpdate: true });
    let reserved = 0;
    for (let round = 0; round < AUTO_REFUSED_RETRY_LIMIT + 3; round += 1) {
      w.advance(AUTO_REFUSED_RETRY_MS);
      if (w.run.reserveAutomatic()) {
        reserved += 1;
        await w.run.tick();
        w.setRecord(
          recordOf(w.now() + 1, { outcome: "refused", phase: "fetch" }),
        );
        await w.run.tick();
        w.advance(1);
      }
    }

    expect(reserved).toBe(AUTO_REFUSED_RETRY_LIMIT + 1);
  });

  test("is not tried again when the refusal came before the release was chosen", async () => {
    const w = await refusedWorld(null);

    w.advance(AUTO_REFUSED_RETRY_MS);

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("is not tried again after a rollback", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "rolled-back" }));
    await w.run.tick();

    w.advance(AUTO_REFUSED_RETRY_MS);

    expect(w.run.reserveAutomatic()).toBe(false);
  });
});

describe("the next release after an automatic update", () => {
  test("is started after an update that ended without a failure", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "updated" }));
    await w.run.tick();
    w.setStatus(NEWER);

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("is started after an update that failed", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "rolled-back" }));
    await w.run.tick();
    w.setStatus(NEWER);

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("lets new work start between two automatic updates", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "rolled-back" }));
    await w.run.tick();

    expect(w.hold.active()).toBe(false);
  });
});

describe("whether the view says the server will start the release by itself", () => {
  const automaticOf = async (w: ReturnType<typeof world>) => {
    const view = await w.run.view();
    return view.kind === "available" ? view.automatic : undefined;
  };

  test("says yes for a release that it would start, even when the setting is off", async () => {
    const w = world({ autoUpdate: false });

    expect(await automaticOf(w)).toBe(true);
  });

  test("says no for a release that cannot be installed", async () => {
    const w = world({
      status: { kind: "available", tag: "v0.22.0", blocker: "dirty" },
    });

    expect(await automaticOf(w)).toBe(false);
  });

  test("says no when nothing can start the update", async () => {
    const w = world({ starter: "none" });

    expect(await automaticOf(w)).toBe(false);
  });

  test("says no for a release that a person cancelled", async () => {
    const w = world({ busy: true });
    await w.run.reserve();
    w.run.cancel();

    expect(await automaticOf(w)).toBe(false);
  });

  test("says no for a release that was already started", async () => {
    const w = world({ lastTag: "v0.22.0" });

    expect(await automaticOf(w)).toBe(false);
  });

  test("says yes for a newer release than the one that was started", async () => {
    const w = world({ lastTag: "v0.21.0" });

    expect(await automaticOf(w)).toBe(true);
  });

  test("says no when the memory cannot be read", async () => {
    const w = world({ readFails: true });

    expect(await automaticOf(w)).toBe(false);
  });

  test("says yes during the pause after a give-up, because it will start later", async () => {
    const w = world({ autoUpdate: true, busy: true });
    w.run.reserveAutomatic();
    w.advance(AUTO_WAIT_MS);
    await w.run.tick();

    expect(await automaticOf(w)).toBe(true);
  });

  test("does not use up the retry of a refused release", async () => {
    const w = world({ autoUpdate: true });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "refused", phase: "fetch" }));
    await w.run.tick();
    w.advance(AUTO_REFUSED_RETRY_MS);

    await w.run.view();

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("adds nothing to a state that is not a new release", async () => {
    const w = world({ status: { kind: "current" } });

    expect(await w.run.view()).toEqual({ kind: "current" });
  });
});

describe("the interval between automatic updates", () => {
  const HOUR = 60 * 60 * 1000;
  // 1時間前に更新が終わり、3時間空ける。あと2時間待つ。
  const WAITING = {
    autoUpdate: true,
    intervalHours: 3,
    lastEndedAtMs: START - HOUR,
  };

  test("neither reserves nor says it could, and holds nothing, while it waits", () => {
    const w = world(WAITING);

    expect([
      w.run.canReserveAutomatic(),
      w.run.reserveAutomatic(),
      w.hold.active(),
    ]).toEqual([false, false, false]);
  });

  test("still waits one millisecond before the interval is over", () => {
    const w = world(WAITING);
    w.advance(2 * HOUR - 1);

    expect(w.run.canReserveAutomatic()).toBe(false);
  });

  test("reserves once the interval is over", () => {
    const w = world(WAITING);
    w.advance(2 * HOUR);

    expect([w.run.canReserveAutomatic(), w.run.reserveAutomatic()]).toEqual([
      true,
      true,
    ]);
  });

  test("does not wait with an interval of 0", () => {
    const w = world({ ...WAITING, intervalHours: 0, lastEndedAtMs: START });

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("does not wait when the time of the last update is unknown", () => {
    const w = world({ ...WAITING, lastEndedAtMs: null });

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("does not start while the memory of the release cannot be read, even when the time is unknown", () => {
    const w = world({ ...WAITING, lastEndedAtMs: null, readFails: true });

    expect(w.run.reserveAutomatic()).toBe(false);
  });

  test("does not wait when the clock went back before the last update", () => {
    const w = world({ ...WAITING, lastEndedAtMs: START + 1 });

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("ends at the same time when the server was restarted after the last update", () => {
    const w = world({ ...WAITING, serverStartedAtMs: START });
    w.advance(2 * HOUR - 1);
    const before = w.run.canReserveAutomatic();
    w.advance(1);

    expect([before, w.run.canReserveAutomatic()]).toEqual([false, true]);
  });

  test("follows a new interval at the next check", () => {
    const w = world(WAITING);
    w.run.canReserveAutomatic();

    w.setIntervalHours(1);
    const shorter = w.run.canReserveAutomatic();
    w.setIntervalHours(24);

    expect([shorter, w.run.canReserveAutomatic()]).toEqual([true, false]);
  });

  test("keeps a reservation when the interval is made longer after it", async () => {
    const w = world({ ...WAITING, intervalHours: 1, busy: true });
    w.run.reserveAutomatic();
    w.setIntervalHours(24);
    await w.run.tick();

    expect(await w.run.view()).toEqual({ kind: "waiting", tag: "v0.22.0" });
  });

  test("starts one update, of the newest release, for the releases that came while it waited", async () => {
    const w = world(WAITING);
    w.run.reserveAutomatic();
    w.advance(HOUR);
    w.setStatus(NEWER);
    w.run.reserveAutomatic();
    w.advance(HOUR);

    w.run.reserveAutomatic();
    await w.run.tick();
    w.setLastEndedAtMs(w.now());
    w.setRecord(recordOf(w.now() + 1, { outcome: "updated" }));
    await w.run.tick();

    expect([w.calls.start, w.lastTag(), w.run.canReserveAutomatic()]).toEqual([
      1,
      "v0.23.0",
      false,
    ]);
  });

  test("lets a person reserve and start at once while it waits", async () => {
    const w = world(WAITING);

    const result = await w.run.reserve();
    await w.run.tick();

    expect([result.ok, w.calls.start]).toEqual([true, 1]);
  });

  test("does not delay the retry of a refused release", async () => {
    const w = world({ ...WAITING, lastEndedAtMs: START - 3 * HOUR });
    w.run.reserveAutomatic();
    await w.run.tick();
    w.setRecord(recordOf(w.now() + 1, { outcome: "refused", phase: "fetch" }));
    await w.run.tick();

    w.advance(AUTO_REFUSED_RETRY_MS);

    expect(w.run.reserveAutomatic()).toBe(true);
  });

  test("says from when the server will start the release by itself while it waits", async () => {
    const w = world(WAITING);

    expect(await w.run.view()).toEqual({
      ...AVAILABLE,
      automatic: true,
      automaticNotBeforeMs: START + 2 * HOUR,
    });
  });

  test.each<[string, Parameters<typeof world>[0]]>([
    ["the interval is over", { lastEndedAtMs: START - 3 * HOUR }],
    ["the interval is 0", { intervalHours: 0 }],
    ["the time of the last update is unknown", { lastEndedAtMs: null }],
    ["the clock went back", { lastEndedAtMs: START + 1 }],
  ])("says no time when %s", async (_name, overrides) => {
    const w = world({ ...WAITING, ...overrides });

    expect(await w.run.view()).toEqual({ ...AVAILABLE, automatic: true });
  });

  // v0.22.0 への更新が失敗して元の版に戻り、起こし直したサーバーが、その記録を読む。
  const ROLLED_BACK = recordOf(START - HOUR, {
    outcome: "rolled-back",
    phase: "rollback",
  });

  test("says from when a newer release will start while the failure of the last update is shown", async () => {
    const w = world({ ...WAITING, status: NEWER, lastTag: "v0.22.0" });
    w.setRecord(ROLLED_BACK);

    expect(await w.run.view()).toMatchObject({
      kind: "failed",
      retry: { tag: "v0.23.0" },
      automaticNext: { tag: "v0.23.0", notBeforeMs: START + 2 * HOUR },
    });
  });

  test.each<[string, Parameters<typeof world>[0]]>([
    ["the release is the one that failed", { status: AVAILABLE }],
    ["the interval is over", { lastEndedAtMs: START - 3 * HOUR }],
    ["there is no new release", { status: { kind: "current" } }],
  ])("adds nothing to a failure when %s", async (_name, overrides) => {
    const w = world({
      ...WAITING,
      status: NEWER,
      lastTag: "v0.22.0",
      ...overrides,
    });
    w.setRecord(ROLLED_BACK);

    const view = await w.run.view();

    expect([view.kind, "automaticNext" in view]).toEqual(["failed", false]);
  });

  test("says no time for a release that was already started", async () => {
    const w = world({ ...WAITING, lastTag: "v0.22.0" });

    expect(await w.run.view()).toEqual({ ...AVAILABLE, automatic: false });
  });

  test("says no time for a release that a person cancelled", async () => {
    const w = world({ ...WAITING, busy: true });
    await w.run.reserve();
    w.run.cancel();

    expect(await w.run.view()).toEqual({ ...AVAILABLE, automatic: false });
  });
});

describe("telling that the memory of the update cannot be read", () => {
  test("tells once while it stays unreadable", async () => {
    const w = world({ autoUpdate: true, readFails: true });

    w.run.reserveAutomatic();
    w.run.reserveAutomatic();
    await w.run.view();

    expect(w.errors.length).toBe(1);
  });

  test("counts the failures that it does not tell", async () => {
    const w = world({ autoUpdate: true, readFails: true });

    w.run.reserveAutomatic();
    w.run.reserveAutomatic();
    w.run.reserveAutomatic();

    expect([w.errors.length, w.counted.length]).toEqual([1, 2]);
  });

  test("tells once when it can be read again, and not before", async () => {
    const w = world({ autoUpdate: true, readFails: true });
    w.run.reserveAutomatic();

    w.setReadFails(false);
    w.run.reserveAutomatic();
    w.run.cancel();
    w.run.reserveAutomatic();

    expect(w.logs).toEqual(["The memory of the update can be read again."]);
  });

  test("tells again when it fails again after it was read", async () => {
    const w = world({ autoUpdate: true, readFails: true });
    w.run.reserveAutomatic();
    w.setReadFails(false);
    await w.run.view();

    w.setReadFails(true);
    await w.run.view();

    expect(w.errors.length).toBe(2);
  });

  test("tells nothing while it is read", async () => {
    const w = world({ autoUpdate: true });

    w.run.reserveAutomatic();

    expect([w.errors, w.logs]).toEqual([[], []]);
  });
});
