import { describe, expect, test } from "bun:test";

import { createFactoryActivity } from "@/server/application/factory-activity";

function activityOf(
  state: {
    run?: { workItemId: string } | undefined;
    itemExists?: boolean;
    control?: boolean;
    processes?: number;
    work?: number;
  } = {},
) {
  return createFactoryActivity({
    runs: { findRunning: () => state.run },
    workItems: {
      findById: () => (state.itemExists === false ? undefined : {}),
    },
    control: { hasActive: () => state.control === true },
    processes: { activeCount: () => state.processes ?? 0 },
    work: { count: () => state.work ?? 0 },
  });
}

describe("createFactoryActivity", () => {
  test("is not running or in flight when nothing moves", () => {
    const activity = activityOf();

    expect([activity.running(), activity.inFlight()]).toEqual([false, false]);
  });

  test("is running while a run of an item is in progress", () => {
    expect(activityOf({ run: { workItemId: "a" } }).running()).toBe(true);
  });

  test("does not count a run whose item is gone", () => {
    expect(
      activityOf({ run: { workItemId: "a" }, itemExists: false }).running(),
    ).toBe(false);
  });

  test("is running while the flow of a run is still active", () => {
    expect(activityOf({ control: true }).running()).toBe(true);
  });

  test("is in flight while a child process runs, though no run is in progress", () => {
    const activity = activityOf({ processes: 1 });

    expect([activity.running(), activity.inFlight()]).toEqual([false, true]);
  });

  test("is in flight while work that the server started runs", () => {
    expect(activityOf({ work: 1 }).inFlight()).toBe(true);
  });

  test("is in flight while a run is in progress", () => {
    expect(activityOf({ control: true }).inFlight()).toBe(true);
  });
});
