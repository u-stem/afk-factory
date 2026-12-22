import { describe, expect, test } from "bun:test";

import {
  START_AFTER_MAX_AHEAD_MS,
  waitsForStartAfter,
} from "@/server/domain/start-after";
import {
  validateWorkItemChanges,
  WORK_ITEM_STATUSES,
} from "@/server/domain/work-item";
import {
  START_AFTER_MAX_DAYS,
  takesStartAfter,
  waitsForStart,
} from "@/shared/start-after-text";

// サーバーは `shared` を import できず、画面と CLI は `server/domain` を import できないので、開始日時の決まりは写しである。
// 写しが、サーバーの決まりと食い違わないことを、ここで確かめる(テストはどの層も import できる)。

const NOW = new Date("2026-12-22T00:00:00.000Z");
const FUTURE = new Date("2026-12-24T08:00:00.000Z");

describe("the copies of the rules on the start time", () => {
  test("reach as far ahead as the server accepts", () => {
    expect(START_AFTER_MAX_DAYS * 24 * 60 * 60 * 1000).toBe(
      START_AFTER_MAX_AHEAD_MS,
    );
  });

  test.each(WORK_ITEM_STATUSES)(
    "let the start time change in %s just as the server does",
    (status) => {
      const changed = validateWorkItemChanges(
        { startAfter: FUTURE },
        {
          id: "item",
          kind: "feature",
          title: "Title",
          description: "",
          productId: null,
          effectiveProductId: null,
          repository: null,
          status,
          causedBy: null,
          pattern: null,
          patternChosenBy: null,
          source: "ui",
          startAfter: null,
          canceledMidRun: false,
        },
        () => undefined,
        undefined,
        () => NOW,
      );

      expect(takesStartAfter(status)).toBe(changed.ok);
    },
  );

  test.each([
    ["before", -1],
    ["at", 0],
    ["after", 1],
  ])("agree with the server %s the start time", (_case, offsetMs) => {
    const now = new Date(FUTURE.getTime() + offsetMs);

    expect(
      waitsForStart(
        { status: "todo", startAfter: FUTURE.toISOString() },
        now.getTime(),
      ),
    ).toBe(waitsForStartAfter(FUTURE, now));
  });
});
