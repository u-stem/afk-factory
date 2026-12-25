import { describe, expect, test } from "bun:test";

import {
  createFillCallTotals,
  fillCallTotalsOfRun,
} from "@/server/application/fill-call-totals";
import { NameOnly } from "@/server/application/loggable-error";
import type { UntotaledLaunch } from "@/server/application/ports/run-launch-repository";
import type { CallTotal } from "@/server/domain/run-cost";

// 起動を `count` 件、実行 `run-1`、`run-2`、… に1件ずつ持つ世界。起動の印は 1 から始まる。
function world(count: number) {
  const totals = new Map<number, readonly CallTotal[]>();
  const all: UntotaledLaunch[] = Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    runId: `run-${index + 1}`,
    telemetryKey: `launch-${index + 1}`,
  }));
  const untotaled = () => all.filter(({ id }) => !totals.has(id));
  const active = new Set<string>();
  const broken = new Set<string>();
  const errors: [string, unknown][] = [];
  const counted: unknown[] = [];
  const state = { stopped: false, listFails: false, yields: 0 };
  const deps = {
    apiCalls: {
      listByLaunch: (runId: string) => {
        if (broken.has(runId)) throw new Error("a stored value");
        return [];
      },
    },
    runLaunches: {
      recordCallTotals: (id: number, value: readonly CallTotal[]) => {
        totals.set(id, value);
      },
      listUntotaledOfRun: (runId: string) => {
        if (state.listFails) throw new Error("a stored value");
        return untotaled().filter((launch) => launch.runId === runId);
      },
      listUntotaled: (page: { afterId: number; limit: number }) =>
        untotaled()
          .filter(({ id }) => id > page.afterId)
          .slice(0, page.limit),
    },
    control: { isActive: (runId: string) => active.has(runId) },
    logError: (message: string, error: unknown) => {
      errors.push([message, error]);
    },
    countError: (error: unknown) => {
      counted.push(error);
    },
    yieldTurn: async () => {
      state.yields += 1;
    },
    isStopped: () => state.stopped,
  };
  return { deps, totals, active, broken, errors, counted, state };
}

describe("fillCallTotalsOfRun", () => {
  test("fills the launches of that run only", () => {
    const { deps, totals } = world(2);

    fillCallTotalsOfRun(deps, "run-2");

    expect([...totals]).toEqual([[2, []]]);
  });

  test("does not throw when the launches cannot be listed", () => {
    const { deps, errors, state } = world(1);
    state.listFails = true;

    fillCallTotalsOfRun(deps, "run-1");

    expect(errors).toEqual([
      [
        "Failed to look for launches without call totals of run run-1:",
        new NameOnly(new Error("a stored value")),
      ],
    ]);
  });
});

describe("createFillCallTotals", () => {
  test("fills the launches of every run and yields after each", async () => {
    const { deps, totals, state } = world(3);

    await createFillCallTotals(deps)();

    expect([[...totals.keys()], state.yields]).toEqual([[1, 2, 3], 3]);
  });

  test("leaves a run whose flow is active until the flow has ended", async () => {
    const { deps, totals, active } = world(2);
    active.add("run-1");
    const fill = createFillCallTotals(deps);

    await fill();
    const during = [...totals.keys()];
    active.clear();
    await fill();

    expect([during, [...totals.keys()]]).toEqual([[2], [2, 1]]);
  });

  test("does not fill a launch whose flow began while it yielded", async () => {
    const { deps, totals, active } = world(2);

    await createFillCallTotals({
      ...deps,
      yieldTurn: async () => {
        active.add("run-2");
      },
    })();

    expect([...totals.keys()]).toEqual([1]);
  });

  test("looks at a limited number of launches and goes on in the next round", async () => {
    const { deps, totals } = world(250);
    const fill = createFillCallTotals(deps);

    await fill();
    const first = totals.size;
    await fill();

    expect([first, totals.size]).toEqual([200, 250]);
  });

  test("gets past launches that cannot be written", async () => {
    const { deps, totals, broken } = world(201);
    for (let run = 1; run <= 200; run += 1) broken.add(`run-${run}`);
    const fill = createFillCallTotals(deps);

    await fill();
    await fill();

    expect([...totals.keys()]).toEqual([201]);
  });

  test("tries a launch that failed again, and logs the failure once but counts each", async () => {
    const { deps, totals, broken, errors, counted } = world(1);
    broken.add("run-1");
    const fill = createFillCallTotals(deps);

    await fill();
    const afterFirst = errors.length;
    await fill();
    await fill();
    broken.clear();
    await fill();

    expect([afterFirst, errors, counted, [...totals.keys()]]).toEqual([
      1,
      [
        [
          "Failed to record the call totals of a launch of run run-1:",
          new NameOnly(new Error("a stored value")),
        ],
      ],
      [new Error("a stored value"), new Error("a stored value")],
      [1],
    ]);
  });

  test("stops in the middle of a round when the watchers have stopped", async () => {
    const { deps, totals, state } = world(3);

    await createFillCallTotals({
      ...deps,
      yieldTurn: async () => {
        state.stopped = true;
      },
    })();

    expect([...totals.keys()]).toEqual([1]);
  });
});
