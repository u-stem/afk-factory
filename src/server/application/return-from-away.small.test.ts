import { describe, expect, test } from "bun:test";

import type { AwaySummary } from "@/server/application/away-summary";
import type {
  AwayEnd,
  AwayPeriod,
  EndedAwayPeriod,
} from "@/server/application/ports/away-period-repository";
import { createReturnFromAway } from "@/server/application/return-from-away";

const AT = new Date("2026-12-20T00:00:00.000Z");

const END: AwayEnd = {
  endedAt: AT,
  lastChangeId: 0,
  endTag: null,
  endCommit: null,
  turns: [],
  workMs: 0,
  costUsd: 0,
  limitedMs: 0,
  scheduledChecks: [],
};

const OPEN: AwayPeriod = {
  id: "away-1",
  startedAt: AT,
  startTag: null,
  startCommit: null,
  firstChangeId: 0,
  autoRunChangeId: null,
  turnsAtStart: [],
  costsAtStart: new Map(),
};

const ENDED: EndedAwayPeriod = { ...OPEN, end: END };

const SUMMARY: AwaySummary = {
  id: "away-1",
  startedAt: AT,
  endedAt: AT,
  turns: [],
  progress: [],
  notices: [],
  work: null,
  transitions: 0,
};

describe("createReturnFromAway when another return ended the away first", () => {
  test("returns the summary of the away that ended", () => {
    const returnFromAway = createReturnFromAway({
      periods: {
        findOpen: () => OPEN,
        // 開いていることを読んだ後に、別の操作が終えた。
        end: () => undefined,
        findEndedById: () => ENDED,
      },
      reader: { closing: () => END, summary: () => SUMMARY },
      clock: { now: () => AT },
      onSaved: () => {
        throw new Error("It must not report a save.");
      },
    });

    expect(returnFromAway("away-1")).toEqual({ ok: true, summary: SUMMARY });
  });
});
