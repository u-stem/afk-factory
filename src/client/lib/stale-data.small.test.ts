import { describe, expect, test } from "bun:test";

import { createSourceStale, createStaleTracker } from "@/client/lib/stale-data";

describe("createStaleTracker", () => {
  test("starts with nothing stale", () => {
    const tracker = createStaleTracker();

    expect(tracker.snapshot().size).toBe(0);
  });

  test("remembers a stale route", () => {
    const tracker = createStaleTracker();
    tracker.mark("item", true);

    expect(tracker.snapshot().has("item")).toBe(true);
  });

  test("forgets a route once it is fresh again", () => {
    const tracker = createStaleTracker();
    tracker.mark("item", true);
    tracker.mark("item", false);

    expect(tracker.snapshot().has("item")).toBe(false);
  });

  test("keeps the other routes when one becomes fresh", () => {
    const tracker = createStaleTracker();
    tracker.mark("item", true);
    tracker.mark("__root__", true);
    tracker.mark("item", false);

    expect(tracker.snapshot().has("__root__")).toBe(true);
  });

  test("tells the listeners when something changes", () => {
    const tracker = createStaleTracker();
    let calls = 0;
    tracker.subscribe(() => {
      calls += 1;
    });
    tracker.mark("item", true);

    expect(calls).toBe(1);
  });

  test("does not tell the listeners when nothing changes", () => {
    const tracker = createStaleTracker();
    let calls = 0;
    tracker.subscribe(() => {
      calls += 1;
    });
    tracker.mark("item", false);
    tracker.mark("item", true);
    tracker.mark("item", true);

    expect(calls).toBe(1);
  });

  test("keeps the same snapshot while nothing changes", () => {
    const tracker = createStaleTracker();
    tracker.mark("item", true);
    const before = tracker.snapshot();
    tracker.mark("item", true);

    expect(tracker.snapshot()).toBe(before);
  });

  test("stops telling a listener that unsubscribed", () => {
    const tracker = createStaleTracker();
    let calls = 0;
    const unsubscribe = tracker.subscribe(() => {
      calls += 1;
    });
    unsubscribe();
    tracker.mark("item", true);

    expect(calls).toBe(0);
  });
});

describe("createSourceStale", () => {
  function setup() {
    const tracker = createStaleTracker();
    return { tracker, source: createSourceStale(tracker.mark) };
  }

  test("marks the route stale when one source is stale", () => {
    const { tracker, source } = setup();
    source("product")("page", false);
    source("items")("page", true);

    expect(tracker.snapshot().has("page")).toBe(true);
  });

  test("keeps the route stale when another source reads fresh afterwards", () => {
    const { tracker, source } = setup();
    source("items")("page", true);
    source("product")("page", false);

    expect(tracker.snapshot().has("page")).toBe(true);
  });

  test("marks the route fresh once every source is fresh", () => {
    const { tracker, source } = setup();
    source("items")("page", true);
    source("product")("page", false);
    source("items")("page", false);

    expect(tracker.snapshot().has("page")).toBe(false);
  });

  test("keeps the sources of other routes apart", () => {
    const { tracker, source } = setup();
    source("items")("page", true);
    source("items")("other", false);

    expect(tracker.snapshot().has("page")).toBe(true);
  });
});
