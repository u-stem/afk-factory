import { describe, expect, test } from "bun:test";

import {
  nextUpdateCheckDelayMs,
  nextUpdateStatus,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_RETRY_DELAY_MS,
  UPDATE_RETRY_LIMIT,
  type UpdateObservation,
  type UpdateStatus,
} from "@/server/domain/update-status";

const COMMIT = "ab".repeat(20);
const OTHER = "cd".repeat(20);
const CURRENT: UpdateObservation = {
  kind: "current",
  head: { tag: "v0.22.0", commit: COMMIT },
};

const AVAILABLE: UpdateObservation = {
  kind: "available",
  tag: "v0.22.0",
  blocker: null,
};

describe("nextUpdateStatus", () => {
  test.each<[string, UpdateObservation]>([
    ["available", AVAILABLE],
    ["not-service", { kind: "not-service" }],
  ])("takes a %s observation as it is", (_name, observation) => {
    expect(nextUpdateStatus({ kind: "unknown" }, observation, COMMIT)).toEqual(
      observation,
    );
  });

  test("says current when the checkout is what the server runs", () => {
    expect(nextUpdateStatus({ kind: "unknown" }, CURRENT, COMMIT)).toEqual({
      kind: "current",
    });
  });

  test("says current when the server does not know what it runs", () => {
    expect(nextUpdateStatus({ kind: "unknown" }, CURRENT, null)).toEqual({
      kind: "current",
    });
  });

  test("asks for a restart when the checkout is not what the server runs", () => {
    expect(nextUpdateStatus({ kind: "unknown" }, CURRENT, OTHER)).toEqual({
      kind: "restart-needed",
      tag: "v0.22.0",
      commit: COMMIT,
    });
  });

  test("keeps the commit alone when the checkout has no tag", () => {
    expect(
      nextUpdateStatus(
        { kind: "unknown" },
        { kind: "current", head: { tag: null, commit: COMMIT } },
        OTHER,
      ),
    ).toEqual({ kind: "restart-needed", tag: null, commit: COMMIT });
  });

  test("lets a newer release win over a restart", () => {
    expect(nextUpdateStatus({ kind: "unknown" }, AVAILABLE, OTHER)).toEqual(
      AVAILABLE,
    );
  });

  test("replaces an available release with a newer observation", () => {
    expect(nextUpdateStatus(AVAILABLE, CURRENT, COMMIT)).toEqual({
      kind: "current",
    });
  });

  test("keeps an available release when the check fails", () => {
    expect(nextUpdateStatus(AVAILABLE, "failed", COMMIT)).toEqual(AVAILABLE);
  });

  test.each<[string, UpdateStatus]>([
    ["checking", { kind: "checking" }],
    ["current", { kind: "current" }],
    ["unknown", { kind: "unknown" }],
    ["not-service", { kind: "not-service" }],
  ])("says unknown when the check fails after %s", (_name, previous) => {
    expect(nextUpdateStatus(previous, "failed", COMMIT)).toEqual({
      kind: "unknown",
    });
  });
});

describe("nextUpdateCheckDelayMs", () => {
  test("looks for a new release every 5 minutes", () => {
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(5 * 60 * 1000);
  });

  test("waits for the usual interval after a check that worked", () => {
    expect(nextUpdateCheckDelayMs(0)).toBe(UPDATE_CHECK_INTERVAL_MS);
  });

  test.each([1, 2, 3])(
    "tries again soon after %d failures in a row",
    (failures) => {
      expect(nextUpdateCheckDelayMs(failures)).toBe(UPDATE_RETRY_DELAY_MS);
    },
  );

  test("goes back to the usual interval after the limit of retries", () => {
    expect(nextUpdateCheckDelayMs(UPDATE_RETRY_LIMIT + 1)).toBe(
      UPDATE_CHECK_INTERVAL_MS,
    );
  });

  test("retries sooner than the usual interval", () => {
    expect(UPDATE_RETRY_DELAY_MS).toBeLessThan(UPDATE_CHECK_INTERVAL_MS);
  });
});
