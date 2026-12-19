import { describe, expect, test } from "bun:test";

import type { FactoryAnswers } from "@/client/features/factory/lib/factory-answers";
import {
  nextOutageChangeAt,
  UPDATE_OUTAGE_LIMIT_MS,
  updateOutage,
} from "@/client/features/factory/lib/update-outage";

const BEGAN = 1_000_000;

function answers(failures: number, failingSince: number | null = BEGAN) {
  return {
    answeredAt: BEGAN - 5_000,
    failures,
    failingSince: failures === 0 ? null : failingSince,
  } satisfies FactoryAnswers;
}

function outageAt(
  kind: string | null,
  silentMs: number,
  state: FactoryAnswers = answers(2),
) {
  return updateOutage({ kind, answers: state, nowMs: BEGAN + silentMs });
}

describe("updateOutage", () => {
  test("is none while the server answers", () => {
    expect(outageAt("updating", UPDATE_OUTAGE_LIMIT_MS * 2, answers(0))).toBe(
      "none",
    );
  });

  test("is none after a single failure, however it is timed", () => {
    expect(outageAt("updating", 2_000, answers(1))).toBe("none");
  });

  test.each(["current", "available", "failed", "checking", null])(
    "is none for a state that is not an update (%p), however long the server is silent",
    (kind) => {
      expect(outageAt(kind, UPDATE_OUTAGE_LIMIT_MS * 2)).toBe("none");
    },
  );

  test.each(["waiting", "updating"])(
    "is restarting for %s after two failures in a row",
    (kind) => {
      expect(outageAt(kind, 5_000)).toBe("restarting");
    },
  );

  test("is restarting just before the limit, counted from the first failure", () => {
    expect(outageAt("updating", UPDATE_OUTAGE_LIMIT_MS - 1)).toBe("restarting");
  });

  test("is lost at the limit of ten minutes from the first failure", () => {
    expect(outageAt("updating", UPDATE_OUTAGE_LIMIT_MS)).toBe("lost");
  });

  test("is not lost right after a laptop wakes up, when the last answer was long ago", () => {
    // 最後に答えたのは3時間前。失敗は、起きた直後に始まった。
    const state = {
      answeredAt: BEGAN - 3 * 60 * 60 * 1000,
      failures: 2,
      failingSince: BEGAN,
    } satisfies FactoryAnswers;

    expect(outageAt("updating", 6_000, state)).toBe("restarting");
  });

  test("has a limit of ten minutes", () => {
    expect(UPDATE_OUTAGE_LIMIT_MS).toBe(10 * 60 * 1000);
  });
});

describe("nextOutageChangeAt", () => {
  function next(
    silentMs: number,
    kind: string | null = "updating",
    state: FactoryAnswers = answers(2),
  ) {
    return nextOutageChangeAt({
      kind,
      answers: state,
      nowMs: BEGAN + silentMs,
    });
  }

  test("is the limit counted from the first failure", () => {
    expect(next(5_000)).toBe(BEGAN + UPDATE_OUTAGE_LIMIT_MS);
  });

  test("is nothing after the limit", () => {
    expect(next(UPDATE_OUTAGE_LIMIT_MS)).toBeNull();
  });

  test("is nothing for a state that is not an update", () => {
    expect(next(5_000, "current")).toBeNull();
  });

  test("is nothing after a single failure", () => {
    expect(next(5_000, "updating", answers(1))).toBeNull();
  });

  test("is nothing while the server answers", () => {
    expect(next(5_000, "updating", answers(0))).toBeNull();
  });
});
