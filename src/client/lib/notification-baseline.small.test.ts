import { describe, expect, test } from "bun:test";

import { createBaseline } from "@/client/lib/notification-baseline";
import type { AttentionEntry } from "@/shared/attention-text";

const FAILURES: readonly AttentionEntry[] = [
  { key: "idle:not_logged_in", kind: "start_blocked", reason: "not_logged_in" },
  {
    key: "idle:review_backlog",
    kind: "review_backlog",
    inReviewCount: 3,
    awaitingInputCount: 0,
    designReviewCount: 0,
  },
];

describe("createBaseline", () => {
  test("marks the entries at hand as handled when enabled", () => {
    const baseline = createBaseline();

    expect(baseline.arm(FAILURES)).toEqual([
      "idle:not_logged_in",
      "idle:review_backlog",
    ]);
  });

  test("waits for the first list when enabled before the factory state is read", () => {
    const baseline = createBaseline();
    baseline.arm(undefined);

    expect(baseline.take(FAILURES)).toEqual([
      "idle:not_logged_in",
      "idle:review_backlog",
    ]);
  });

  test("marks only the first list that arrives", () => {
    const baseline = createBaseline();
    baseline.arm(undefined);
    baseline.take(FAILURES);

    expect(baseline.take(FAILURES)).toBeUndefined();
  });

  test("keeps waiting while the state is still unread", () => {
    const baseline = createBaseline();
    baseline.arm(undefined);
    baseline.take(undefined);

    expect(baseline.take(FAILURES)).toEqual([
      "idle:not_logged_in",
      "idle:review_backlog",
    ]);
  });

  test("marks nothing when the state was read at enabling", () => {
    const baseline = createBaseline();
    baseline.arm(FAILURES);

    expect(baseline.take(FAILURES)).toBeUndefined();
  });

  test("stops waiting once disabled", () => {
    const baseline = createBaseline();
    baseline.arm(undefined);
    baseline.cancel();

    expect(baseline.take(FAILURES)).toBeUndefined();
  });
});
