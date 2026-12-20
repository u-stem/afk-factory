import { describe, expect, test } from "bun:test";

import {
  createRunControl,
  runFlowsIn,
  RunStopped,
} from "@/server/application/run-control";

describe("createRunControl", () => {
  test("aborts the signal of a stopped flow", () => {
    const control = createRunControl();
    const stop = control.begin("run-1");

    control.stop("run-1");

    expect(stop.signal.aborted).toBe(true);
  });

  test("passes the check before a stop", () => {
    const stop = createRunControl().begin("run-1");

    expect(() => stop.check()).not.toThrow();
  });

  test("throws on the check after a stop", () => {
    const control = createRunControl();
    const stop = control.begin("run-1");
    control.stop("run-1");

    expect(() => stop.check()).toThrow(RunStopped);
  });

  test("refuses the critical section after a stop", () => {
    const control = createRunControl();
    const stop = control.begin("run-1");
    control.stop("run-1");

    expect(() => stop.enterCritical()).toThrow(RunStopped);
  });

  test("does not abort inside the critical section", () => {
    const control = createRunControl();
    const stop = control.begin("run-1");
    stop.enterCritical();

    control.stop("run-1");

    expect(stop.signal.aborted).toBe(false);
  });

  test.each([
    ["outside the critical section", false, true],
    ["inside the critical section", true, false],
  ])("tells whether it can stop (%s)", (_case, critical, expected) => {
    const control = createRunControl();
    const stop = control.begin("run-1");
    if (critical) stop.enterCritical();

    expect(control.canStop("run-1")).toBe(expected);
  });

  test("can stop a run without a flow", () => {
    expect(createRunControl().canStop("run-1")).toBe(true);
  });

  test("ignores a stop for a run without a flow", () => {
    expect(() => createRunControl().stop("run-1")).not.toThrow();
  });

  test.each([
    ["while the flow runs", false, true],
    ["after the flow ends", true, false],
  ])("tells whether the flow is active (%s)", (_case, ended, expected) => {
    const control = createRunControl();
    const stop = control.begin("run-1");
    if (ended) stop.end();

    expect(control.isActive("run-1")).toBe(expected);
  });

  test("keeps the newer flow of the same run when the older one ends", () => {
    const control = createRunControl();
    const older = control.begin("run-1");
    control.begin("run-1");

    older.end();

    expect(control.isActive("run-1")).toBe(true);
  });

  test("stops the older flow of the same run when a newer one begins", () => {
    const control = createRunControl();
    const older = control.begin("run-1");

    control.begin("run-1");

    expect(older.signal.aborted).toBe(true);
  });

  test("stays active while an older flow of the same run has not ended", () => {
    const control = createRunControl();
    control.begin("run-1");
    const newer = control.begin("run-1");

    newer.end();

    expect([control.hasActive(), control.isActive("run-1")]).toEqual([
      true,
      true,
    ]);
  });

  test.each([
    ["no flow", false, false],
    ["a flow that has not ended", true, true],
  ])("tells whether any flow is active (%s)", (_case, begun, expected) => {
    const control = createRunControl();
    if (begun) control.begin("run-1");

    expect(control.hasActive()).toBe(expected);
  });

  test("lists no run when no flow has begun", () => {
    expect(createRunControl().activeRunIds()).toEqual([]);
  });

  test("lists the runs of the flows that have not ended", () => {
    const control = createRunControl();
    control.begin("run-1");
    control.begin("run-2");

    expect(control.activeRunIds()).toEqual(["run-1", "run-2"]);
  });

  test("lists a run once when it has two flows", () => {
    const control = createRunControl();
    control.begin("run-1");
    control.begin("run-1");

    expect(control.activeRunIds()).toEqual(["run-1"]);
  });

  test("does not list a run whose flow has ended", () => {
    const control = createRunControl();
    control.begin("run-1").end();

    expect(control.activeRunIds()).toEqual([]);
  });

  test("lists a run whose flow was stopped but has not ended", () => {
    const control = createRunControl();
    control.begin("run-1");

    control.stop("run-1");

    expect(control.activeRunIds()).toEqual(["run-1"]);
  });

  test("stops every flow, even inside the critical section", () => {
    const control = createRunControl();
    const first = control.begin("run-1");
    const second = control.begin("run-2");
    second.enterCritical();

    control.stopAll();

    expect([first.signal.aborted, second.signal.aborted]).toEqual([true, true]);
  });

  test("stops a flow begun after stopping all", () => {
    const control = createRunControl();
    control.stopAll();

    expect(control.begin("run-1").signal.aborted).toBe(true);
  });
});

describe("flows kept across evaluations", () => {
  const SLOT = Symbol.for("afk-factory.test-run-flows");

  test("sees a flow of the previous evaluation that is still draining", () => {
    const holder = {};
    const previous = createRunControl(runFlowsIn(holder, SLOT));
    previous.begin("run-1");
    previous.stopAll();

    expect(createRunControl(runFlowsIn(holder, SLOT)).hasActive()).toBe(true);
  });

  test("lists the runs of the flows of the previous evaluation", () => {
    const holder = {};
    const previous = createRunControl(runFlowsIn(holder, SLOT));
    previous.begin("run-1");
    previous.stopAll();

    expect(createRunControl(runFlowsIn(holder, SLOT)).activeRunIds()).toEqual([
      "run-1",
    ]);
  });

  test("frees the slot once the flow of the previous evaluation ends", () => {
    const holder = {};
    const previous = createRunControl(runFlowsIn(holder, SLOT));
    const flow = previous.begin("run-1");
    previous.stopAll();
    flow.end();

    expect(createRunControl(runFlowsIn(holder, SLOT)).hasActive()).toBe(false);
  });

  test("does not close the new evaluation by the stop of the previous one", () => {
    const holder = {};
    const previous = createRunControl(runFlowsIn(holder, SLOT));
    previous.stopAll();

    const flow = createRunControl(runFlowsIn(holder, SLOT)).begin("run-2");

    expect(flow.signal.aborted).toBe(false);
  });

  test("stops the flows of the previous evaluation from the new one", () => {
    const holder = {};
    const flow = createRunControl(runFlowsIn(holder, SLOT)).begin("run-1");

    createRunControl(runFlowsIn(holder, SLOT)).stopAll();

    expect(flow.signal.aborted).toBe(true);
  });

  test("keeps one set of flows in the holder", () => {
    const holder = {};

    expect(runFlowsIn(holder, SLOT)).toBe(runFlowsIn(holder, SLOT));
  });

  test("replaces a value in the slot that is not a set of flows", () => {
    const holder = { [SLOT]: "left over" };

    expect(runFlowsIn(holder, SLOT)).toBeInstanceOf(Set);
  });
});
