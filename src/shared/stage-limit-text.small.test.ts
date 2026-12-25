import { describe, expect, test } from "bun:test";

import { mockupSkipReason } from "@/server/domain/design-mockup";
import { refutationSkipReason } from "@/server/domain/design-refutation";
import {
  documentCap,
  type GateDocument,
  limitsWhileWriting,
} from "@/server/domain/gate-document";
import { prePrReviewSkipReason } from "@/server/domain/pre-pr-review";
import { prePrFixSkipReason } from "@/server/domain/pre-pr-review-fix";
import type { RunLeft } from "@/server/domain/stage-cap";
import {
  LIMITED_STAGES as SERVER_STAGES,
  type StageLimits,
  stageLimitsOf,
} from "@/server/domain/stage-limits";
import {
  LIMITED_STAGE_LABELS,
  LIMITED_STAGES,
  type LimitedStage,
  reviewTotalText,
  stageLimitChangedText,
  stageLimitErrorText,
  type StageLimitValues,
  stageStartText,
  stageStartTexts,
  stageTotalText,
} from "@/shared/stage-limit-text";
import { LIMIT_DEFAULTS } from "@/shared/stage-limits.test-support";

const { values: DEFAULTS, ranges, starts } = LIMIT_DEFAULTS;
const RUN = { timeLimitMinutes: 60, budgetUsd: 10 };

describe("the stages", () => {
  test("are the stages of the server in the same order", () => {
    expect(LIMITED_STAGES).toEqual(SERVER_STAGES);
  });

  test("all have a label", () => {
    expect(Object.keys(LIMITED_STAGE_LABELS)).toEqual([...SERVER_STAGES]);
  });
});

describe("stageLimitChangedText", () => {
  test("is undefined while both limits are the defaults", () => {
    expect(stageLimitChangedText("design", DEFAULTS, DEFAULTS)).toBeUndefined();
  });

  test.each([
    ["designTimeMinutes", 25],
    ["designBudgetUsd", 8],
  ])("tells the defaults when %s differs", (key, value) => {
    expect(
      stageLimitChangedText("design", { ...DEFAULTS, [key]: value }, DEFAULTS),
    ).toBe("既定から変更（既定は15分、5米ドル）");
  });
});

describe("stageLimitErrorText", () => {
  test("tells the field, the range and why for a time out of the range", () => {
    expect(
      stageLimitErrorText("design", "designTimeMinutes", true, ranges),
    ).toBe(
      "設計の時間は 1 から 480 の整数で入れてください。480分は1回の実行の上限の最大です。0 にして工程を切ることはできません。",
    );
  });

  test("tells the field, the range and why for an amount that is not a number", () => {
    expect(
      stageLimitErrorText(
        "prePrReviewTotal",
        "prePrReviewTotalBudgetUsd",
        false,
        ranges,
      ),
    ).toBe(
      "分けて読むレビューの全体の金額は数ではありません。0.1 から 100 の数で入れてください。100米ドルは1回の実行の上限の最大です。0 にして工程を切ることはできません。",
    );
  });
});

// 実行が、工程を始めるかを決める関数。実行の残りが、1回の実行の上限の全部のときの答えである。
const STARTS: Partial<
  Record<LimitedStage, (left: RunLeft, limits: StageLimits) => boolean>
> = {
  requirements: (left, limits) => documentStarts("requirements", left, limits),
  design: (left, limits) => documentStarts("design", left, limits),
  refutation: (left, { refutation, refutationAnswer: answer }) =>
    refutationSkipReason(left, { refutation, answer }) === undefined,
  mockup: (left, { mockup }) => mockupSkipReason(left, mockup) === undefined,
  prePrReview: (left, { prePrReview: limit }) =>
    prePrReviewSkipReason({ empty: false, left, limit }) === undefined,
  prePrFix: (left, { prePrFix }) =>
    prePrFixSkipReason(left, prePrFix) === undefined,
};

function documentStarts(
  document: GateDocument,
  left: RunLeft,
  limits: StageLimits,
): boolean {
  return (
    documentCap(limitsWhileWriting(document, [], limits[document]), {
      spent: { costUsd: 0, activeMs: 0 },
      left,
    }).kind === "cap"
  );
}

describe("stageStartText", () => {
  // 今の既定、下げた上限、上げた上限のどれでも、実行が使う条件と同じ境目で知らせる。
  test.each([
    ["the defaults", 1],
    ["lowered limits", 0.5],
    ["raised limits", 3],
  ])("speaks exactly when the run would not start the stage (%s)", (_n, by) => {
    const limits: StageLimitValues = { ...DEFAULTS };
    for (const [key, value] of Object.entries(DEFAULTS)) {
      Object.assign(limits, {
        [key]: key.endsWith("TimeMinutes") ? Math.ceil(value * by) : value * by,
      });
    }
    const budgets = Array.from({ length: 121 }, (_, index) => index / 10);
    const times = Array.from({ length: 61 }, (_, index) => index);
    const runs = [
      ...budgets.map((budgetUsd) => ({ budgetUsd, timeLimitMinutes: 480 })),
      ...times.map((timeLimitMinutes) => ({
        budgetUsd: 100,
        timeLimitMinutes,
      })),
    ];

    const wrong = LIMITED_STAGES.flatMap((stage) =>
      runs.filter((run) => {
        const left = {
          budgetUsd: run.budgetUsd,
          timeMs: run.timeLimitMinutes * 60_000,
        };
        const begins = STARTS[stage]?.(left, stageLimitsOf(limits)) ?? true;
        const said = stageStartText(stage, limits, run, starts) !== undefined;
        return begins === said;
      }),
    );

    expect(wrong).toEqual([]);
  });

  test("tells what the refutation needs", () => {
    expect(
      stageStartText("refutation", DEFAULTS, { ...RUN, budgetUsd: 2 }, starts),
    ).toBe(
      "1回の実行の上限が2米ドルでは、設計の反証を始められません。反論への答えと後の工程の分を残すため、3.5米ドル以上が要ります。",
    );
  });

  test("tells that the design needs more than the reserve", () => {
    expect(
      stageStartText("design", DEFAULTS, { ...RUN, budgetUsd: 0.5 }, starts),
    ).toBe(
      "1回の実行の上限が0.5米ドルでは、設計を始められません。後の工程の分を残すため、0.5米ドルより多く要ります。",
    );
  });

  test("tells both when the time and the money are short", () => {
    expect(
      stageStartText(
        "mockup",
        DEFAULTS,
        { timeLimitMinutes: 5, budgetUsd: 1 },
        starts,
      ),
    ).toBe(
      "1回の実行の上限が5分と1米ドルでは、画面の見本を始められません。後の工程の分を残すため、15分以上と、2.5米ドル以上が要ります。",
    );
  });
});

describe("stageStartTexts", () => {
  test("is empty with the defaults", () => {
    expect(stageStartTexts(DEFAULTS, RUN, starts)).toEqual([]);
  });

  test("tells every stage that cannot start, in the order of the stages", () => {
    expect(
      stageStartTexts(DEFAULTS, { ...RUN, budgetUsd: 2 }, starts).map(
        (text) => /では、(.+)を始められません/.exec(text)?.[1],
      ),
    ).toEqual(["設計の反証", "画面の見本", "PR 前のレビュー（1人）"]);
  });
});

describe("stageStartTexts for the flow that writes both documents", () => {
  const both = (run: typeof RUN) =>
    stageStartTexts(DEFAULTS, run, starts).filter((text) =>
      text.includes("要件と設計の両方"),
    );

  // どちらか一方だけなら始められる間も、両方を書く流れは、2つの予備を残せないと始まらない。
  test("speaks exactly when the run could write one document but not both", () => {
    const runs = [
      ...Array.from({ length: 31 }, (_, index) => ({
        budgetUsd: index / 10,
        timeLimitMinutes: 480,
      })),
      ...Array.from({ length: 31 }, (_, index) => ({
        budgetUsd: 100,
        timeLimitMinutes: index,
      })),
    ];
    const { requirements } = stageLimitsOf(DEFAULTS);

    const wrong = runs.filter((run) => {
      const left = {
        budgetUsd: run.budgetUsd,
        timeMs: run.timeLimitMinutes * 60_000,
      };
      const starts = (after: readonly GateDocument[]) =>
        documentCap(limitsWhileWriting("requirements", after, requirements), {
          spent: { costUsd: 0, activeMs: 0 },
          left,
        }).kind === "cap";
      return (starts([]) && !starts(["design"])) !== (both(run).length === 1);
    });

    expect(wrong).toEqual([]);
  });

  test("tells what the flow needs", () => {
    expect(both({ timeLimitMinutes: 8, budgetUsd: 0.8 })).toEqual([
      "1回の実行の上限が8分と0.8米ドルでは、要件と設計の両方を書く流れを始められません。後の工程の分を残すため、10分より多くと、1米ドルより多く要ります。",
    ]);
  });
});

describe("reviewTotalText", () => {
  test("is undefined while the total is not less than one reader", () => {
    expect(reviewTotalText(DEFAULTS)).toBeUndefined();
  });

  test("tells the amount that is used", () => {
    expect(reviewTotalText({ ...DEFAULTS, prePrReviewTotalBudgetUsd: 1 })).toBe(
      "1人の上限の2米ドルより小さいので、全体の上限には2米ドルを使います。",
    );
  });
});

describe("stageTotalText", () => {
  test("tells both when both are over", () => {
    expect(stageTotalText(DEFAULTS, RUN)).toBe(
      "工程の上限の合計は88分と24米ドルで、1回の実行の上限の60分と10米ドルを超えます。",
    );
  });

  test("tells only the money when only the money is over", () => {
    expect(stageTotalText(DEFAULTS, { ...RUN, timeLimitMinutes: 88 })).toBe(
      "工程の上限の合計は24米ドルで、1回の実行の上限の10米ドルを超えます。",
    );
  });

  test("counts the review once, with the larger of one reader and the total", () => {
    expect(
      stageTotalText(
        { ...DEFAULTS, prePrReviewBudgetUsd: 8 },
        { ...RUN, timeLimitMinutes: 480 },
      ),
    ).toBe(
      "工程の上限の合計は24.5米ドルで、1回の実行の上限の10米ドルを超えます。",
    );
  });

  test("is undefined when neither is over", () => {
    expect(
      stageTotalText(DEFAULTS, { timeLimitMinutes: 88, budgetUsd: 24 }),
    ).toBeUndefined();
  });
});
