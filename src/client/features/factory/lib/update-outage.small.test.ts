import { describe, expect, test } from "bun:test";

import { STALE_NOTICE_DELAY_MS } from "@/client/features/factory/lib/live-polling";
import {
  nextOutageChangeAt,
  UPDATE_OUTAGE_LIMIT_MS,
  updateOutage,
} from "@/client/features/factory/lib/update-outage";

const ANSWERED = 1_000_000;
const FAILING = { answeredAt: ANSWERED, failing: true } as const;

function outageAt(
  kind: string | null,
  silentMs: number,
  answers: { answeredAt: number | null; failing: boolean } = FAILING,
) {
  return updateOutage({ kind, answers, nowMs: ANSWERED + silentMs });
}

describe("updateOutage", () => {
  test("is none while the server answers", () => {
    expect(
      outageAt("updating", UPDATE_OUTAGE_LIMIT_MS * 2, {
        answeredAt: ANSWERED,
        failing: false,
      }),
    ).toBe("none");
  });

  test("is none when the server has never answered", () => {
    expect(
      outageAt("updating", 60_000, { answeredAt: null, failing: true }),
    ).toBe("none");
  });

  test.each(["current", "available", "failed", "checking", null])(
    "is none for a state that is not an update (%p), however long the server is silent",
    (kind) => {
      expect(outageAt(kind, UPDATE_OUTAGE_LIMIT_MS * 2)).toBe("none");
    },
  );

  test("is none for a single failure, before the notice delay", () => {
    expect(outageAt("updating", STALE_NOTICE_DELAY_MS - 1)).toBe("none");
  });

  test.each(["waiting", "updating"])(
    "is restarting for %s when the server is silent for the notice delay",
    (kind) => {
      expect(outageAt(kind, STALE_NOTICE_DELAY_MS)).toBe("restarting");
    },
  );

  test("is restarting just before the limit", () => {
    expect(outageAt("updating", UPDATE_OUTAGE_LIMIT_MS - 1)).toBe("restarting");
  });

  test("is lost at the limit of ten minutes", () => {
    expect(outageAt("updating", UPDATE_OUTAGE_LIMIT_MS)).toBe("lost");
  });

  test("is lost after a closed laptop wakes up and the server does not answer", () => {
    expect(outageAt("updating", 3 * 60 * 60 * 1000)).toBe("lost");
  });

  test("has a limit of ten minutes", () => {
    expect(UPDATE_OUTAGE_LIMIT_MS).toBe(10 * 60 * 1000);
  });
});

describe("nextOutageChangeAt", () => {
  function next(silentMs: number, kind: string | null = "updating") {
    return nextOutageChangeAt({
      kind,
      answers: FAILING,
      nowMs: ANSWERED + silentMs,
    });
  }

  test("is the end of the notice delay at first", () => {
    expect(next(5_000)).toBe(ANSWERED + STALE_NOTICE_DELAY_MS);
  });

  test("is the limit after the notice delay", () => {
    expect(next(STALE_NOTICE_DELAY_MS)).toBe(ANSWERED + UPDATE_OUTAGE_LIMIT_MS);
  });

  test("is nothing after the limit", () => {
    expect(next(UPDATE_OUTAGE_LIMIT_MS)).toBeNull();
  });

  test("is nothing for a state that is not an update", () => {
    expect(next(5_000, "current")).toBeNull();
  });

  test("is nothing while the server answers", () => {
    expect(
      nextOutageChangeAt({
        kind: "updating",
        answers: { answeredAt: ANSWERED, failing: false },
        nowMs: ANSWERED,
      }),
    ).toBeNull();
  });
});
