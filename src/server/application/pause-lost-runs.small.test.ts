import { describe, expect, test } from "bun:test";

import { createPauseLostRuns } from "@/server/application/pause-lost-runs";
import type { Run } from "@/server/application/ports/run-repository";
import {
  createRunControl,
  type RunControl,
  type RunFlows,
} from "@/server/application/run-control";
import { createRunFixture } from "@/server/application/run-fixture.test-support";

const NOW = new Date("2026-12-22T09:00:00.000Z");

const run = createRunFixture(NOW);

function named(name: string): Error {
  const error = new Error("row values that must not be logged");
  error.name = name;
  return error;
}

// 進行中の実行と、その書き込みの偽物。`failure` があれば、一時停止の書き込みは投げる。
function world(
  options: {
    readonly running?: readonly Run[];
    readonly control?: RunControl;
    /** 作業項目が、進行中でなくなっているか。 */
    readonly moved?: boolean;
  } = {},
) {
  const running = options.running ?? [run()];
  const control = options.control ?? createRunControl();
  const paused: string[] = [];
  const logs: string[] = [];
  const errors: [string, unknown][] = [];
  const failure: { write?: Error; list?: Error; only?: string } = {};
  const counted: unknown[] = [];
  const pauseLost = createPauseLostRuns({
    countError: (error) => {
      counted.push(error);
    },
    runs: {
      listRunning: () => {
        if (failure.list !== undefined) throw failure.list;
        return running;
      },
      update: () => true,
    },
    workItems: {
      setStatus: (_id, _from, _to, change) => {
        if (
          failure.write !== undefined &&
          (failure.only === undefined || failure.only === change.runId)
        ) {
          throw failure.write;
        }
        if (options.moved === true) return false;
        paused.push(change.runId ?? "");
        return true;
      },
    },
    cleanups: { schedule: () => undefined },
    control,
    clock: { now: () => NOW },
    log: (message) => {
      logs.push(message);
    },
    logError: (message, error) => {
      errors.push([message, error]);
    },
  });
  return { pauseLost, control, paused, logs, errors, counted, failure };
}

describe("which running runs are taken as lost", () => {
  test("leaves a run whose flow is registered", () => {
    const { pauseLost, control, paused } = world();
    control.begin("run-0");

    pauseLost();

    expect(paused).toEqual([]);
  });

  test("leaves a run whose flow was told to stop but has not ended", () => {
    const { pauseLost, control, paused } = world();
    control.begin("run-0");
    control.stop("run-0");

    pauseLost();

    expect(paused).toEqual([]);
  });

  test("leaves a run whose flow is in a section that cannot be stopped", () => {
    const { pauseLost, control, paused } = world();
    control.begin("run-0").enterCritical();

    pauseLost();

    expect(paused).toEqual([]);
  });

  test("leaves a run whose flow of the previous evaluation has not ended", () => {
    const flows: RunFlows = new Set();
    const previous = createRunControl(flows);
    previous.begin("run-0");
    previous.stopAll();
    const { pauseLost, paused } = world({ control: createRunControl(flows) });

    pauseLost();

    expect(paused).toEqual([]);
  });

  test("takes a run whose flow has ended", () => {
    const { pauseLost, control, paused } = world();
    control.begin("run-0").end();

    pauseLost();

    expect(paused).toEqual(["run-0"]);
  });
});

describe("the log of a lost run", () => {
  test("names the run that was paused", () => {
    const { pauseLost, logs } = world();

    pauseLost();

    expect(logs).toEqual([
      "Run run-0 had no running flow, so it is now paused",
    ]);
  });

  test("says that the run was failed when its item had moved on", () => {
    const { pauseLost, logs } = world({ moved: true });

    pauseLost();

    expect(logs).toEqual([
      "Run run-0 had no running flow, so it is now failed",
    ]);
  });
});

describe("when the recovery cannot be written", () => {
  test("does not throw", () => {
    const { pauseLost, failure } = world();
    failure.write = named("SQLiteError");

    expect(pauseLost).not.toThrow();
  });

  test("logs the run and only the name of the error", () => {
    const { pauseLost, failure, errors } = world();
    failure.write = named("SQLiteError");

    pauseLost();

    expect(errors).toEqual([
      ["Failed to pause run run-0, which has no running flow:", "SQLiteError"],
    ]);
  });

  test("logs a value that is not an error as unknown", () => {
    const errors: unknown[] = [];
    const pauseLost = createPauseLostRuns({
      countError: () => {},
      runs: { listRunning: () => [run()], update: () => true },
      workItems: {
        setStatus: () => {
          // oxlint-disable-next-line typescript/only-throw-error -- Error でない値が投げられたときの記録を確かめるため
          throw "broken";
        },
      },
      cleanups: { schedule: () => undefined },
      control: createRunControl(),
      clock: { now: () => NOW },
      log: () => undefined,
      logError: (_message, error) => {
        errors.push(error);
      },
    });

    pauseLost();

    expect(errors).toEqual(["unknown"]);
  });

  test("logs the same failure once over several rounds", () => {
    const { pauseLost, failure, errors } = world();
    failure.write = named("SQLiteError");

    pauseLost();
    pauseLost();

    expect(errors).toHaveLength(1);
  });

  test("counts the same failure in every round", () => {
    const { pauseLost, failure, counted } = world();
    failure.write = named("SQLiteError");

    pauseLost();
    pauseLost();

    expect(counted).toEqual([failure.write, failure.write]);
  });

  test("logs again when the failure changes", () => {
    const { pauseLost, failure, errors } = world();
    failure.write = named("SQLiteError");
    pauseLost();
    failure.write = named("TypeError");

    pauseLost();

    expect(errors.map(([, name]) => name)).toEqual([
      "SQLiteError",
      "TypeError",
    ]);
  });

  test("logs again when the same failure comes back after a success", () => {
    const { pauseLost, failure, errors } = world();
    failure.write = named("SQLiteError");
    pauseLost();
    delete failure.write;
    pauseLost();
    failure.write = named("SQLiteError");

    pauseLost();

    expect(errors).toHaveLength(2);
  });

  test("pauses the run on a later round", () => {
    const { pauseLost, failure, paused } = world();
    failure.write = named("SQLiteError");
    pauseLost();
    delete failure.write;

    pauseLost();

    expect(paused).toEqual(["run-0"]);
  });

  test("still pauses the other lost runs", () => {
    const { pauseLost, failure, paused } = world({
      running: [run(), run({ id: "run-1", workItemId: "item-1" })],
    });
    failure.write = named("SQLiteError");
    failure.only = "run-0";

    pauseLost();

    expect(paused).toEqual(["run-1"]);
  });
});

describe("when the running runs cannot be read", () => {
  test("does not throw", () => {
    const { pauseLost, failure } = world();
    failure.list = named("SQLiteError");

    expect(pauseLost).not.toThrow();
  });

  test("counts the same failure in every round", () => {
    const { pauseLost, failure, counted } = world();
    failure.list = named("SQLiteError");

    pauseLost();
    pauseLost();

    expect(counted).toEqual([failure.list, failure.list]);
  });

  test("logs the same failure once over several rounds", () => {
    const { pauseLost, failure, errors } = world();
    failure.list = named("SQLiteError");

    pauseLost();
    pauseLost();

    expect(errors).toEqual([
      ["Failed to look for runs without a running flow:", "SQLiteError"],
    ]);
  });
});
