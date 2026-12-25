import { describe, expect, test } from "bun:test";

import {
  automaticUpdateWaitEndMs,
  resolveUpdateView,
  UPDATE_RECORD_WAIT_MS,
  UPDATE_STALL_MS,
  type UpdateAttempt,
  type UpdateRecord,
} from "@/server/domain/update-run";
import type { UpdateStatus } from "@/server/domain/update-status";

const OLD = "ab".repeat(20);
const NEW = "cd".repeat(20);
const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const SERVER_STARTED = NOW - 60 * 60 * 1000;
const NEW_VERSION = { tag: "v0.22.0", commit: NEW };
const START_AFTER_SERVER = SERVER_STARTED + 1;

const AVAILABLE: UpdateStatus = {
  kind: "available",
  tag: "v0.22.0",
  blocker: null,
};

describe("automaticUpdateWaitEndMs", () => {
  const HOUR = 60 * 60 * 1000;

  test.each<[string, number, number | null, number | null]>([
    ["there is no interval", 0, NOW, null],
    ["the time of the last update is unknown", 3, null, null],
    ["the last update is later than now", 24, NOW + 1, null],
    ["the last update just ended", 3, NOW, NOW + 3 * HOUR],
    ["one millisecond is left", 3, NOW - 3 * HOUR + 1, NOW + 1],
    ["the interval is just over", 3, NOW - 3 * HOUR, null],
    ["the interval is long over", 1, NOW - 24 * HOUR, null],
  ])(
    "answers when the wait ends when %s",
    (_case, intervalHours, lastEndedAtMs, expected) => {
      expect(
        automaticUpdateWaitEndMs({ intervalHours, lastEndedAtMs, nowMs: NOW }),
      ).toBe(expected);
    },
  );
});

function record(overrides: Partial<UpdateRecord> = {}): UpdateRecord {
  return {
    phase: "tools",
    outcome: null,
    from: { tag: "v0.21.0", commit: OLD },
    to: { tag: "v0.22.0", commit: NEW },
    message: null,
    startedAtMs: NOW - 30_000,
    updatedAtMs: NOW - 5_000,
    ...overrides,
  };
}

function resolve(input: {
  attempt?: UpdateAttempt;
  record?: UpdateRecord | undefined;
  status?: UpdateStatus;
  commit?: string | null;
  nowMs?: number;
}) {
  return resolveUpdateView({
    status: input.status ?? AVAILABLE,
    attempt: input.attempt ?? { kind: "none" },
    record: input.record,
    nowMs: input.nowMs ?? NOW,
    server: {
      commit: input.commit === undefined ? OLD : input.commit,
      startedAtMs: SERVER_STARTED,
    },
  });
}

const STARTED: UpdateAttempt = {
  kind: "started",
  tag: "v0.22.0",
  startedAtMs: NOW - 40_000,
  holding: true,
};

describe("an update that the screen reserved", () => {
  test("is waiting before it starts, and the server holds", () => {
    expect(resolve({ attempt: { kind: "waiting", tag: "v0.22.0" } })).toEqual({
      view: { kind: "waiting", tag: "v0.22.0" },
      holds: true,
      settled: false,
    });
  });

  test("is a failure with the reason when it could not start", () => {
    expect(
      resolve({ attempt: { kind: "not-started", message: "no way" } }),
    ).toEqual({
      view: {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: "no way",
        retry: { tag: "v0.22.0" },
      },
      holds: false,
      settled: false,
    });
  });

  test("is updating until the record appears", () => {
    expect(resolve({ attempt: STARTED })).toEqual({
      view: { kind: "updating", tag: "v0.22.0" },
      holds: true,
      settled: false,
    });
  });

  test("fails as refused when the record does not appear in time", () => {
    const late = resolve({
      attempt: { ...STARTED, startedAtMs: NOW - UPDATE_RECORD_WAIT_MS },
    });

    expect(late).toMatchObject({
      view: { kind: "failed", outcome: "refused", message: null },
      holds: false,
    });
  });

  test("does not take the record of an older update as its own", () => {
    const older = record({
      outcome: "rolled-back",
      startedAtMs: STARTED.startedAtMs - 1,
    });

    expect(resolve({ attempt: STARTED, record: older }).view.kind).toBe(
      "updating",
    );
  });

  test("follows the record that was written after it started", () => {
    expect(
      resolve({ attempt: STARTED, record: record({ phase: "hold" }) }),
    ).toEqual({
      view: { kind: "updating", tag: "v0.22.0" },
      holds: true,
      settled: false,
    });
  });

  test("shows the version of the record as the target while updating", () => {
    const view = resolve({
      attempt: { ...STARTED, tag: "v0.21.9" },
      record: record(),
    }).view;

    expect(view).toEqual({ kind: "updating", tag: "v0.22.0" });
  });

  test("shows the target of the update from the start while the record has no versions yet", () => {
    expect(
      resolve({
        attempt: STARTED,
        record: record({ from: null, to: null, phase: "fetch" }),
      }).view,
    ).toEqual({ kind: "updating", tag: "v0.22.0" });
  });

  test("stops holding when the record says it failed", () => {
    const failed = resolve({
      attempt: STARTED,
      record: record({
        phase: "rollback",
        outcome: "rolled-back",
        message: "更新に失敗しました",
      }),
    });

    expect(failed).toEqual({
      view: {
        kind: "failed",
        outcome: "rolled-back",
        from: { tag: "v0.21.0", commit: OLD },
        to: { tag: "v0.22.0", commit: NEW },
        message: "更新に失敗しました",
        retry: { tag: "v0.22.0" },
      },
      holds: false,
      settled: false,
    });
  });

  test("fails as unconfirmed and stops holding when the record is not written for the stall limit", () => {
    const stalled = resolve({
      attempt: STARTED,
      record: record({ updatedAtMs: NOW - UPDATE_STALL_MS }),
    });

    expect(stalled).toMatchObject({
      view: { kind: "failed", outcome: "unconfirmed" },
      holds: false,
    });
  });

  test.each(["updated", "current", "left-stopped"] as const)(
    "goes back to the status of the watch when the record ends as %s",
    (outcome) => {
      expect(
        resolve({ attempt: STARTED, record: record({ outcome }) }),
      ).toEqual({ view: AVAILABLE, holds: false, settled: true });
    },
  );

  test("offers no retry when the new release cannot be installed", () => {
    const blocked: UpdateStatus = {
      kind: "available",
      tag: "v0.22.0",
      blocker: "dirty",
    };

    expect(
      resolve({
        attempt: { kind: "not-started", message: "x" },
        status: blocked,
      }).view,
    ).toMatchObject({ kind: "failed", retry: null });
  });
});

describe("an update that this server did not start", () => {
  test("shows nothing of its own without a record", () => {
    expect(resolve({})).toEqual({
      view: AVAILABLE,
      holds: false,
      settled: false,
    });
  });

  test("shows an update in progress when the server runs the version it started from", () => {
    expect(resolve({ record: record() })).toEqual({
      view: { kind: "updating", tag: "v0.22.0" },
      holds: false,
      settled: false,
    });
  });

  test("does not know the target of an update in progress that has no versions yet", () => {
    expect(
      resolve({
        record: record({
          from: null,
          to: null,
          phase: "fetch",
          startedAtMs: START_AFTER_SERVER,
        }),
      }).view,
    ).toEqual({ kind: "updating", tag: null });
  });

  test("shows an update in progress when the server runs the version it updates to", () => {
    expect(
      resolve({ record: record({ phase: "verify" }), commit: NEW }).view,
    ).toEqual({ kind: "updating", tag: "v0.22.0" });
  });

  test("ignores a record of an update from a version that the server does not run", () => {
    expect(resolve({ record: record(), commit: "ef".repeat(20) })).toEqual({
      view: AVAILABLE,
      holds: false,
      settled: false,
    });
  });

  test("matches a short commit of the server", () => {
    expect(
      resolve({ record: record(), commit: OLD.slice(0, 7) }).view.kind,
    ).toBe("updating");
  });

  test("hides a finished failure when the server runs the version it updated to, after another update", () => {
    expect(
      resolve({
        record: record({ outcome: "rolled-back", message: "reason" }),
        commit: NEW,
      }).view,
    ).toEqual(AVAILABLE);
  });

  test("hides a finished failure of another version", () => {
    expect(
      resolve({
        record: record({ outcome: "refused" }),
        commit: "ef".repeat(20),
      }).view,
    ).toEqual(AVAILABLE);
  });

  test.each(["rolled-back", "refused", "unconfirmed"] as const)(
    "shows a failure that ended as %s without versions only when it began while the server ran",
    (outcome) => {
      const view = (startedAtMs: number) =>
        resolve({
          record: record({ outcome, from: null, to: NEW_VERSION, startedAtMs }),
        }).view.kind;

      expect([view(SERVER_STARTED + 1), view(SERVER_STARTED - 1)]).toEqual([
        "failed",
        "available",
      ]);
    },
  );

  test("shows a failure that began from the version that the server runs", () => {
    expect(
      resolve({
        record: record({ outcome: "rolled-back", message: "reason" }),
      }).view,
    ).toMatchObject({ kind: "failed", outcome: "rolled-back" });
  });

  test("shows nothing of an update in progress that has not been written for the stall limit, because it may be mended", () => {
    expect(
      resolve({ record: record({ updatedAtMs: NOW - UPDATE_STALL_MS }) }),
    ).toEqual({ view: AVAILABLE, holds: false, settled: false });
  });

  test("shows nothing when the time of the record cannot be read", () => {
    expect(resolve({ record: record({ updatedAtMs: null }) }).view).toEqual(
      AVAILABLE,
    );
  });

  test("hides an update that left the service stopped, because the server answers", () => {
    expect(
      resolve({ record: record({ outcome: "left-stopped" }) }).view,
    ).toEqual(AVAILABLE);
  });

  test("hides the record of the update that made this server", () => {
    expect(
      resolve({ record: record({ outcome: "updated" }), commit: NEW }).view,
    ).toEqual(AVAILABLE);
  });

  test("shows a failure without versions only when it began while this server ran", () => {
    const refused = (startedAt: number) =>
      resolve({
        record: record({
          outcome: "refused",
          from: null,
          to: null,
          startedAtMs: startedAt,
        }),
      }).view.kind;

    expect([refused(SERVER_STARTED + 1), refused(SERVER_STARTED - 1)]).toEqual([
      "failed",
      "available",
    ]);
  });

  test("compares by the time when the server does not know its version", () => {
    expect(
      resolve({ record: record({ outcome: "rolled-back" }), commit: null }).view
        .kind,
    ).toBe("failed");
  });

  test("does not hold", () => {
    expect(resolve({ record: record() }).holds).toBe(false);
  });
});
