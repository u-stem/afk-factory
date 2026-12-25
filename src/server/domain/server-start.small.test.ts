import { describe, expect, test } from "bun:test";

import {
  isServerStopSignal,
  type PreviousServerStart,
  SERVER_STOP_SIGNALS,
  serverStartReason,
  type StopMark,
} from "@/server/domain/server-start";

const PID = 4242;
const STARTED_AT = new Date("2026-12-25T00:00:00.000Z");
const ENDED_AT = new Date("2026-12-25T09:00:00.000Z");

const RUNNING: PreviousServerStart = {
  pid: PID,
  startedAt: STARTED_AT,
  end: null,
};

function endedBy(
  by: NonNullable<PreviousServerStart["end"]>["by"],
): PreviousServerStart {
  return { ...RUNNING, end: { at: ENDED_AT, by } };
}

// 終わりの `ago` ミリ秒前に置いた印。
function mark(change: Partial<StopMark> = {}, ago = 1000): StopMark {
  return {
    pid: PID,
    by: "update",
    at: new Date(ENDED_AT.getTime() - ago),
    confirmed: false,
    ...change,
  };
}

describe("serverStartReason", () => {
  test("is unknown when there is no earlier start", () => {
    expect(serverStartReason(null, [mark({ confirmed: true })])).toBe(
      "unknown",
    );
  });

  test.each(["update", "manual"] as const)(
    "is what the mark says after a SIGTERM marked as %s",
    (by) => {
      expect(serverStartReason(endedBy("SIGTERM"), [mark({ by })])).toBe(by);
    },
  );

  test.each(["SIGINT", "SIGHUP"] as const)(
    "is a person after %s, whatever the marks say",
    (signal) => {
      expect(serverStartReason(endedBy(signal), [mark()])).toBe("manual");
    },
  );

  test.each([
    ["there is no mark", []],
    ["the mark is for another server", [mark({ pid: 7 })]],
    ["the mark is older than two minutes", [mark({}, 120_001)]],
    ["the mark was put after the signal", [mark({}, -1)]],
  ])("is unknown after a SIGTERM when %s", (_case, marks) => {
    expect(serverStartReason(endedBy("SIGTERM"), marks)).toBe("unknown");
  });

  test.each([
    ["at the moment of the signal", 0],
    ["two minutes before it", 120_000],
  ])("uses a mark put %s", (_case, ago) => {
    expect(serverStartReason(endedBy("SIGTERM"), [mark({}, ago)])).toBe(
      "update",
    );
  });

  test("is unknown when the way it ended is not a known one", () => {
    expect(serverStartReason(endedBy(null), [mark()])).toBe("unknown");
  });

  test("is what a confirmed mark says when the server wrote no end", () => {
    const marks = [mark({ pid: 7, by: "manual" }), mark({ confirmed: true })];

    expect(serverStartReason(RUNNING, marks)).toBe("update");
  });

  test("uses a confirmed mark however old it is", () => {
    const old = mark({ confirmed: true, at: STARTED_AT });

    expect(serverStartReason(RUNNING, [old])).toBe("update");
  });

  test.each([
    ["there is no mark", []],
    ["the mark is not confirmed", [mark()]],
    [
      "the confirmed mark is for another server",
      [mark({ pid: 7, confirmed: true })],
    ],
    [
      "the mark is for an earlier server that had the same pid",
      [mark({ confirmed: true, at: new Date(STARTED_AT.getTime() - 1) })],
    ],
  ])("is an unexpected stop without an end when %s", (_case, marks) => {
    expect(serverStartReason(RUNNING, marks)).toBe("unexpected");
  });
});

describe("isServerStopSignal", () => {
  test("knows the signals of the list, and nothing else", () => {
    expect(
      [...SERVER_STOP_SIGNALS, "SIGKILL", null].map(isServerStopSignal),
    ).toEqual([true, true, true, false, false]);
  });
});
