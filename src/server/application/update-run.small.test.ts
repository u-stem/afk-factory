import { describe, expect, test } from "bun:test";

import { createFactoryHold } from "@/server/application/factory-hold";
import type { UpdateStart } from "@/server/application/ports/update-starter";
import { createUpdateRun } from "@/server/application/update-run";
import {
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
  const calls = { start: 0, mayStart: 0, recheck: 0, reads: 0 };
  let startResult: UpdateStart =
    typeof options.starter === "object" ? options.starter : { ok: true };
  // 更新を始める口が答えるまで、止められる。
  let release: (() => void) | undefined;
  let blockStart = false;
  const run = createUpdateRun({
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
    clock,
    server: { commit: OLD, startedAtMs: START - 60 * 60 * 1000 },
    onMayStart: () => {
      calls.mayStart += 1;
    },
    isStopped: () => stopped,
  });
  return {
    run,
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
    ]).toEqual([{ ok: true }, 0, false, AVAILABLE]);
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
    expect(await world().run.view()).toEqual(AVAILABLE);
  });
});
