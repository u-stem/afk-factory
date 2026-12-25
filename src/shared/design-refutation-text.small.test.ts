import { describe, expect, test } from "bun:test";

import {
  CONDITION_EVIDENCE_WORDS,
  leavesMust,
  OBJECTION_DROP_REASONS,
  OBJECTION_SUBJECTS,
  REFUTATION_ANSWER_STOPS,
  REFUTATION_REASONS,
  type RefutationResult,
} from "@/server/domain/design-refutation";
import {
  type DesignRefutationView,
  dropReasonText,
  leftMustObjections,
  objectionEvidenceText,
  objectionSubjectText,
  type ObjectionView,
  otherObjectionsText,
  refutationLine,
  refutationResultText,
} from "@/shared/design-refutation-text";
import { REFUTATION_SAMPLE } from "@/shared/design-refutation.test-support";

const [MUST, NITS] = REFUTATION_SAMPLE.objections;
if (MUST === undefined || NITS === undefined) throw new Error("no sample");

const REFUTED: DesignRefutationView = {
  ...REFUTATION_SAMPLE,
  objections: [],
  dropped: [],
};

describe("refutationLine", () => {
  test("says that there is no record, and not that there was no objection", () => {
    expect(refutationLine(null)).toBe("反証: 記録なし");
  });

  test("says that there was no objection", () => {
    expect(refutationLine(REFUTED)).toBe("反証: 反論はありませんでした");
  });

  test("counts the objections by their answer", () => {
    expect(refutationLine({ ...REFUTED, objections: [MUST, NITS, NITS] })).toBe(
      "反証: 反論3件（直した2件、直さなかった1件）",
    );
  });

  test("leaves out an answer that nobody gave", () => {
    expect(refutationLine({ ...REFUTED, objections: [NITS] })).toBe(
      "反証: 反論1件（直した1件）",
    );
  });

  test("does not say that there was no objection when some were refused", () => {
    expect(
      refutationLine({ ...REFUTED, dropped: REFUTATION_SAMPLE.dropped }),
    ).toBe("反証: 受け取れる反論はありませんでした（受け取らなかった反論1件）");
  });
});

describe("refutationResultText", () => {
  test("says why the objections got no answer", () => {
    expect(
      refutationResultText({
        ...REFUTED,
        objections: [{ ...MUST, answer: null }],
        answerStop: "time_cap",
      }),
    ).toBe(
      "反論1件（答えを得られませんでした。反論への答えの時間の上限に達したため）",
    );
  });

  test("says why the refutation did not finish", () => {
    expect(
      refutationResultText({
        ...REFUTED,
        outcome: "failed",
        reason: "budget_cap",
      }),
    ).toBe("行えませんでした（設計の反証の金額の上限に達したため）");
  });

  test("says why the refutation was skipped", () => {
    expect(
      refutationResultText({
        ...REFUTED,
        outcome: "skipped",
        reason: "budget_short",
      }),
    ).toBe("見送りました（1回の実行の残りの金額が足りなかったため）");
  });

  test("says only that it did not finish when the response has no reason", () => {
    expect(
      refutationResultText({ ...REFUTED, outcome: "failed", reason: null }),
    ).toBe("行えませんでした");
  });

  test("has a text for every reason of the server", () => {
    const texts = REFUTATION_REASONS.map((reason) =>
      refutationResultText({ ...REFUTED, outcome: "failed", reason }),
    );

    expect(texts.filter((text) => !text.endsWith("ため）"))).toEqual([]);
  });

  test("has a text for every reason of the server for no answer", () => {
    const texts = REFUTATION_ANSWER_STOPS.map((answerStop) =>
      refutationResultText({ ...REFUTED, objections: [MUST], answerStop }),
    );

    expect(texts.filter((text) => !text.endsWith("ため）"))).toEqual([]);
  });
});

describe("otherObjectionsText", () => {
  test.each([
    [2, 0, "ほかの反論2件"],
    [0, 1, "受け取らなかった反論1件"],
    [2, 1, "ほかの反論2件、受け取らなかった反論1件"],
  ])("counts %d others and %d refused", (objections, dropped, expected) => {
    expect(otherObjectionsText(objections, dropped)).toBe(expected);
  });
});

describe("the words for one objection", () => {
  test("has a name for every subject of the server", () => {
    expect(
      OBJECTION_SUBJECTS.map(objectionSubjectText).filter(
        (text) => text === undefined || text === "",
      ),
    ).toEqual([]);
  });

  test("calls the subjects that are no section by the headings of the design", () => {
    expect(
      (["approach", "impact", "split", "flow"] as const).map(
        objectionSubjectText,
      ),
    ).toEqual(["方針", "影響の範囲", "分ける案", "処理の流れ"]);
  });

  test.each<[ObjectionView["evidence"][number], string]>([
    [{ kind: "code", path: "src/a.ts", line: 12 }, "src/a.ts:12"],
    [{ kind: "code", path: "src/a.ts", line: null }, "src/a.ts"],
    [
      { kind: "criterion", number: 3 },
      `${CONDITION_EVIDENCE_WORDS.criterion} 3`,
    ],
    [
      { kind: "constraint", number: 2 },
      `${CONDITION_EVIDENCE_WORDS.constraint} 2`,
    ],
  ])("writes the evidence %p in the words of the server", (evidence, text) => {
    expect(objectionEvidenceText(evidence)).toBe(text);
  });

  test("has a text for every reason of the server to refuse an objection", () => {
    expect(
      OBJECTION_DROP_REASONS.map(dropReasonText).filter(
        (text) => !text.endsWith("ため"),
      ),
    ).toEqual([]);
  });
});

describe("leftMustObjections", () => {
  // サーバーの判断と、画面の判断に、同じ反証を渡す。
  const CASES: readonly (readonly ObjectionView[])[] = [
    [],
    [MUST],
    [{ ...MUST, answer: null }],
    [{ ...MUST, answer: { status: "fixed", reason: "Done." } }],
    [{ ...NITS, answer: { status: "declined", reason: "No." } }],
  ];

  test("finds one exactly when the server stops for the objections", () => {
    const stops = (objections: readonly ObjectionView[]) => {
      const result: RefutationResult = {
        outcome: "refuted",
        reason: null,
        objections,
        dropped: [],
        answerStop: null,
      };
      return leavesMust(result);
    };

    expect(
      CASES.map(
        (objections) =>
          leftMustObjections({ ...REFUTED, objections }).length > 0,
      ),
    ).toEqual(CASES.map(stops));
  });

  test("finds none without a record", () => {
    expect(leftMustObjections(null)).toEqual([]);
  });
});
