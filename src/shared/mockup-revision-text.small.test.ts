import { describe, expect, test } from "bun:test";

import {
  RUN_LIMIT_PLACE_TEXT,
  STAGE_LIMIT_PLACE_TEXT,
} from "@/shared/limit-place-text";
import {
  mockupRevisionGoesOn,
  mockupRevisionLimitPlaceText,
  mockupRevisionPlacesText,
  mockupRevisionReasonText,
  mockupRevisionResultText,
  type MockupRevisionView,
} from "@/shared/mockup-revision-text";

const revision = (
  over: Partial<MockupRevisionView> = {},
): MockupRevisionView => ({
  number: 1,
  note: "Move the box.",
  places: [],
  result: null,
  costUsd: 0,
  activeMs: 0,
  requestedAt: "2026-12-25T01:00:00.000Z",
  finishedAt: null,
  ...over,
});

const DECLINED = { outcome: "declined", reason: "The box stays." } as const;

describe("the texts of a revision of a mockup", () => {
  test.each<
    [
      string,
      MockupRevisionView["result"],
      [string, string | undefined, string | undefined],
    ]
  >([
    ["open", null, ["まだ終わっていません", undefined, undefined]],
    [
      "drawn",
      { outcome: "drawn", reason: null },
      ["直しました", undefined, undefined],
    ],
    ["declined", DECLINED, ["直しませんでした", "The box stays.", undefined]],
    [
      "skipped",
      { outcome: "skipped", reason: "time_short" },
      [
        "直せませんでした",
        "1回の実行の残りの時間が足りなかったため",
        RUN_LIMIT_PLACE_TEXT,
      ],
    ],
    [
      "stopped at the limit of the stage",
      { outcome: "failed", reason: "budget_cap" },
      [
        "直せませんでした",
        "画面のモックアップの金額の上限に達したため",
        STAGE_LIMIT_PLACE_TEXT,
      ],
    ],
    [
      "failed by the agent",
      { outcome: "failed", reason: "agent_error" },
      ["直せませんでした", "エージェントの起動が終わらなかったため", undefined],
    ],
    [
      "without a mockup to revise",
      { outcome: "failed", reason: "no_current_mockup" },
      ["直せませんでした", "今のモックアップを用意できなかったため", undefined],
    ],
    [
      "failed in the preparation",
      { outcome: "failed", reason: "setup_failed" },
      ["直せませんでした", "準備のコマンドが通りませんでした", undefined],
    ],
  ])(
    "tells the result, the reason, and the place of the limit (%s)",
    (_name, result, expected) => {
      const one = revision({ result });

      expect([
        mockupRevisionResultText(one, "paused"),
        mockupRevisionReasonText(one, true),
        mockupRevisionLimitPlaceText(one),
      ]).toEqual(expected);
    },
  );

  test.each([
    ["running", "まだ終わっていません", true],
    ["paused", "まだ終わっていません", true],
    ["succeeded", "途中で終わりました", false],
    ["failed", "途中で終わりました", false],
    ["canceled", "中止しました", false],
  ] as const)(
    "tells whether an open revision goes on, by the result of its run (%s)",
    (runResult, text, goesOn) => {
      const open = revision();
      const closed = revision({ result: DECLINED });

      expect([
        mockupRevisionResultText(open, runResult),
        mockupRevisionGoesOn(open, runResult),
        mockupRevisionResultText(closed, runResult),
        mockupRevisionGoesOn(closed, runResult),
      ]).toEqual([text, goesOn, "直しませんでした", false]);
    },
  );

  test.each(["budget_exceeded", "time_exceeded"] as const)(
    "tells where to change the limit of the run (%s)",
    (reason) => {
      expect(
        mockupRevisionLimitPlaceText(
          revision({ result: { outcome: "failed", reason } }),
        ),
      ).toBe(RUN_LIMIT_PLACE_TEXT);
    },
  );

  test("tells only that the note went against the design when the text of the agent is not shown", () => {
    expect(
      mockupRevisionReasonText(revision({ result: DECLINED }), false),
    ).toBe("注文が設計の文と食い違うため");
  });

  const PLACES = [
    { number: 4, label: "Search", heading: null },
    { number: 12, label: "", heading: "After" },
  ];

  test.each([
    ["with the words of the mockup", PLACES, true, "4「Search」、12"],
    ["with the numbers only", PLACES, false, "4、12"],
    ["for a note without a place", [], true, undefined],
    ["that cannot be read back", null, true, "読み込めませんでした"],
  ])("tells the places %s", (_name, places, showText, expected) => {
    expect(mockupRevisionPlacesText(revision({ places }), showText)).toBe(
      expected,
    );
  });
});
