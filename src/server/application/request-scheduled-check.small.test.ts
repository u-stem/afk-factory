import { describe, expect, test } from "bun:test";

import type { ListScheduledChecks } from "@/server/application/list-scheduled-checks";
import { createRequestScheduledCheck } from "@/server/application/request-scheduled-check";

const NOW = new Date("2026-12-02T09:00:00.000Z");
type Row = NonNullable<ReturnType<ListScheduledChecks>>[number];

const SETTING = {
  id: "c1",
  repositoryId: "r1",
  name: "audit",
  enabled: true,
  approvedCommand: "bun audit",
  schedule: { cadence: "daily", minuteOfDay: 540 },
  passGhLogin: false,
} as const;
const ROW: Row = {
  state: "ready",
  name: "audit",
  registration: { name: "audit", run: "bun audit", prompt: "Fix it" },
  setting: SETTING,
  repository: { id: "r1", fullName: "acme/web" },
  progress: { nextDueAt: NOW, activity: null, last: null, block: null },
  results: [],
};

function request(row: Partial<Row>, openItem = false) {
  const done: unknown[] = [];
  const ask = createRequestScheduledCheck({
    list: (productId) =>
      productId === "p1" ? [{ ...ROW, ...row }] : undefined,
    rounds: { request: (id, at) => done.push([id, at]) },
    problems: { hasOpenItem: () => openItem },
    clock: { now: () => NOW },
    onRequested: () => done.push("watch"),
  });
  return { ask, done };
}

describe("createRequestScheduledCheck", () => {
  test.each(["ready", "config_unread"] as const)(
    "asks the watcher to run a check at once (%s)",
    (state) => {
      const { ask, done } = request({ state });

      expect(ask("p1", "c1")).toEqual({ ok: true });
      expect(done).toEqual([["c1", NOW], "watch"]);
    },
  );

  test.each([
    ["command_changed", "command_changed"],
    ["not_in_config", "not_in_config"],
    ["config_unreadable", "config_unreadable"],
    ["config_invalid", "config_unreadable"],
  ] as const)("refuses a check in the state %s", (state, reason) => {
    const { ask, done } = request({ state });

    expect(ask("p1", "c1")).toEqual({ ok: false, reason });
    expect(done).toEqual([]);
  });

  test("refuses a check whose item is not finished", () => {
    const { ask, done } = request({}, true);

    expect(ask("p1", "c1")).toEqual({
      ok: false,
      reason: "previous_item_open",
    });
    expect(done).toEqual([]);
  });

  test("refuses a check that is switched off", () => {
    const setting = { ...SETTING, enabled: false };

    expect(request({ setting }).ask("p1", "c1")).toEqual({
      ok: false,
      reason: "not_scheduled",
    });
  });

  test.each([
    ["p1", "c9"],
    ["p2", "c1"],
  ])("does not find the check of %s and %s", (productId, checkId) => {
    expect(request({}).ask(productId, checkId)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
