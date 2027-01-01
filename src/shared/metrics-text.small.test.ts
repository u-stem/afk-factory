import { describe, expect, test } from "bun:test";

import {
  CHANGE_FLAG_GROUP_KEYS as SERVER_FLAG_GROUPS,
  CHANGE_SIZE_KEYS as SERVER_SIZES,
} from "@/server/domain/change-size";
import {
  INTERNAL_ERROR_SOURCES,
  OTHER_INTERNAL_ERROR,
  RETURNED_FAILURES,
  UNKNOWN_ERROR_KIND,
} from "@/server/domain/internal-error";
import { PRE_PR_RESULT_KEYS as SERVER_PRE_PR_RESULT_KEYS } from "@/server/domain/metrics";
import { AUDIT_ASPECT_KEYS } from "@/server/domain/metrics-aspects";
import { STOP_REASON_KEYS } from "@/server/domain/metrics-failures";
import { SPENDING_KEYS as SERVER_SPENDING_KEYS } from "@/server/domain/metrics-spending";
import {
  PRE_PR_REVIEW_FAILURE_REASONS as SERVER_FAILURE_REASONS,
  PRE_PR_REVIEW_SKIP_REASONS as SERVER_SKIP_REASONS,
} from "@/server/domain/pre-pr-review";
import {
  REVIEW_FLAG_KINDS,
  reviewFlagLabel,
} from "@/server/domain/review-flags";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";
import {
  ASPECT_ROWS,
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_FLAG_GROUP_LABELS,
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_FLAG_KINDS,
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  CHANGE_TABLE_TITLES,
  closeReasonRowLabel,
  failureEmptyText,
  INTERNAL_ERROR_SOURCE_LABELS,
  internalErrorKindText,
  internalErrorRows,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  MODEL_CALL_TEXT,
  modelCallCoverageText,
  modelCallEmptyText,
  modelCallOthersLabel,
  PRE_PR_FAILURE_REASONS,
  PRE_PR_REASON_LABELS,
  PRE_PR_RESULT_KEYS,
  PRE_PR_RESULT_LABELS,
  PRE_PR_REVIEW_METRIC_LABELS,
  PRE_PR_SKIP_REASONS,
  prePrReasonRowLabel,
  prePrReviewFindingLabel,
  prePrReviewWithMustLabel,
  type RecordedCount,
  recordedCountText,
  recordingNote,
  REVIEW_METRIC_LABELS,
  reviewWithMustLabel,
  SPENDING_KEYS,
  stopReasonRows,
} from "@/shared/metrics-text";

describe("METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("SPENDING_KEYS", () => {
  test("lists the kinds of work in the order of the server", () => {
    expect(SPENDING_KEYS).toEqual([...SERVER_SPENDING_KEYS]);
  });
});

describe("METRIC_NONE_TEXT", () => {
  test("is the dash used for numbers that cannot be given", () => {
    expect(METRIC_NONE_TEXT).toBe("—");
  });
});

describe("closeReasonRowLabel", () => {
  test("puts the reason after the name of the close reasons", () => {
    expect(closeReasonRowLabel("方針違い")).toBe("閉じた理由: 方針違い");
  });
});

describe("REVIEW_METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(REVIEW_METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("reviewWithMustLabel", () => {
  test("names the ratio of the reviews that have a must finding", () => {
    expect(reviewWithMustLabel()).toBe("MUST のあるレビューの割合");
  });
});

describe("CHANGE_SIZE_KEYS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(CHANGE_SIZE_KEYS).toEqual([...SERVER_SIZES]);
  });
});

describe("CHANGE_SIZE_LABELS", () => {
  test("gives every size its own label", () => {
    const labels = CHANGE_SIZE_KEYS.map((key) => CHANGE_SIZE_LABELS[key]);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("CHANGE_FLAG_GROUP_KEYS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(CHANGE_FLAG_GROUP_KEYS).toEqual([...SERVER_FLAG_GROUPS]);
  });
});

describe("CHANGE_FLAG_GROUP_LABELS", () => {
  test("gives every group its own label", () => {
    const labels = CHANGE_FLAG_GROUP_KEYS.map(
      (key) => CHANGE_FLAG_GROUP_LABELS[key],
    );
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("CHANGE_FLAG_KINDS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(CHANGE_FLAG_KINDS).toEqual([...REVIEW_FLAG_KINDS]);
  });
});

describe("CHANGE_FLAG_KIND_LABELS", () => {
  test("gives every kind its own label", () => {
    const labels = CHANGE_FLAG_KINDS.map(
      (kind) => CHANGE_FLAG_KIND_LABELS[kind],
    );
    expect(new Set(labels).size).toBe(labels.length);
  });

  test.each(REVIEW_FLAG_KINDS)("is the name of the server for %s", (kind) => {
    expect(reviewFlagLabel(kind)).toBe(CHANGE_FLAG_KIND_LABELS[kind]);
  });
});

describe("CHANGE_TABLE_TITLES", () => {
  test("gives every table its own title", () => {
    const titles = Object.values(CHANGE_TABLE_TITLES);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe("PRE_PR_RESULT_KEYS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(PRE_PR_RESULT_KEYS).toEqual([...SERVER_PRE_PR_RESULT_KEYS]);
  });
});

describe("PRE_PR_RESULT_LABELS", () => {
  test("names each group so that it reads on its own", () => {
    expect(PRE_PR_RESULT_KEYS.map((key) => PRE_PR_RESULT_LABELS[key])).toEqual([
      "MUST の指摘あり",
      "MUST の指摘なし",
      "レビューなし",
    ]);
  });
});

describe("PRE_PR_FAILURE_REASONS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(PRE_PR_FAILURE_REASONS).toEqual([...SERVER_FAILURE_REASONS]);
  });
});

describe("PRE_PR_SKIP_REASONS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(PRE_PR_SKIP_REASONS).toEqual([...SERVER_SKIP_REASONS]);
  });
});

describe("PRE_PR_REASON_LABELS", () => {
  test("gives every reason its own label", () => {
    const labels = Object.values(PRE_PR_REASON_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("prePrReasonRowLabel", () => {
  test("puts the reason after the name of the failures", () => {
    expect(prePrReasonRowLabel("failed", "no_report")).toBe(
      "終えられなかった理由: 報告が得られない",
    );
  });

  test("puts the reason after the name of the skips", () => {
    expect(prePrReasonRowLabel("skipped", "empty_diff")).toBe(
      "見送った理由: 差分が空",
    );
  });
});

describe("PRE_PR_REVIEW_METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(PRE_PR_REVIEW_METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("prePrReviewWithMustLabel", () => {
  test("names the ratio of the pre-PR reviews that have a must finding", () => {
    expect(prePrReviewWithMustLabel()).toBe("PR 前の MUST のあるレビュー");
  });
});

describe("prePrReviewFindingLabel", () => {
  test("names the findings of a label of the pre-PR reviews", () => {
    expect(prePrReviewFindingLabel("must")).toBe("PR 前の MUST の指摘");
  });
});

describe("MODEL_CALL_TEXT", () => {
  test("gives every word its own text", () => {
    const words = Object.values(MODEL_CALL_TEXT);
    expect(new Set(words).size).toBe(words.length);
  });
});

describe("modelCallCoverageText", () => {
  test("says how many of the launches delivered records", () => {
    expect(modelCallCoverageText(39, 34)).toBe("記録が届いた起動 34 / 39");
  });
});

describe("modelCallEmptyText", () => {
  test("says there were no launches", () => {
    expect(modelCallEmptyText(0)).toBe("この期間に、起動はありません。");
  });

  test("says no records arrived for the launches", () => {
    expect(modelCallEmptyText(39)).toBe(
      "この期間の起動39件に、記録は届いていません。",
    );
  });
});

describe("modelCallOthersLabel", () => {
  test("says how many models were folded into the row", () => {
    expect(modelCallOthersLabel(12)).toBe("その他12件");
  });
});

describe("ASPECT_ROWS", () => {
  test("has the keys of the server in the same order", () => {
    expect(ASPECT_ROWS.map(({ key }) => key)).toEqual([...AUDIT_ASPECT_KEYS]);
  });
});

describe("the words of the failures", () => {
  const NOW = new Date("2026-12-25T03:00:00.000Z");
  const SINCE = "2026-12-10T03:00:00.000Z";
  const recorded = (
    count: number | null,
    recording: RecordedCount["recording"],
  ): RecordedCount => ({ count, recording, since: SINCE });

  test.each([
    ["the whole period", recorded(12, "full"), "12件", undefined],
    ["no errors", recorded(0, "full"), "0件", undefined],
    [
      "a part of the period",
      recorded(12, "partial"),
      "12件以上",
      "12月10日からの記録",
    ],
    ["no record", recorded(null, "none"), "記録なし", undefined],
  ])("writes the count of %s", (_case, one, text, note) => {
    expect([recordedCountText(one), recordingNote(one, NOW)]).toEqual([
      text,
      note,
    ]);
  });

  test("writes the year of a record that began in another year", () => {
    expect(
      recordingNote(
        { count: 1, recording: "partial", since: "2025-12-10T03:00:00.000Z" },
        NOW,
      ),
    ).toBe("2025年12月10日からの記録");
  });

  test.each([
    ["the whole period", "full", "この期間に内部エラーはありません。"],
    ["a part of the period", "partial", "この期間に内部エラーはありません。"],
    [
      "none of the period",
      "none",
      "この期間は、記録を始める前か、保存の期限を過ぎています。",
    ],
  ] as const)(
    "says there was nothing in a record of %s",
    (_case, recording, text) => {
      expect(failureEmptyText("内部エラー", recording)).toBe(text);
    },
  );

  test("lists the reasons that were counted, the largest first", () => {
    expect(
      stopReasonRows(
        stopReasonCounts({
          checks_failed: 1,
          paused_without_failure: 3,
          unrecorded: 1,
        }),
      ),
    ).toEqual([
      {
        id: "paused_without_failure",
        label: "失敗せずに一時停止",
        count: 3,
      },
      { id: "checks_failed", label: "検証が通りませんでした", count: 1 },
      { id: "unrecorded", label: "理由の記録なし", count: 1 },
    ]);
  });

  test("has a row for every reason of the server", () => {
    const every = Object.fromEntries(STOP_REASON_KEYS.map((key) => [key, 1]));

    expect(
      stopReasonRows(stopReasonCounts(every))
        .map(({ id }) => id)
        .toSorted(),
    ).toEqual([...STOP_REASON_KEYS].toSorted());
  });

  // 追加した後のタスクに着手できるかを見る処理とは、別のものである。
  test("names the check that is asked for before a task is added", () => {
    expect(INTERNAL_ERROR_SOURCE_LABELS.readiness_check).toBe("追加前の確認");
  });

  test("gives every source of the server its own name", () => {
    const names = Object.values(INTERNAL_ERROR_SOURCE_LABELS);

    expect([
      Object.keys(INTERNAL_ERROR_SOURCE_LABELS).toSorted(),
      new Set(names).size,
    ]).toEqual([
      [...INTERNAL_ERROR_SOURCES, OTHER_INTERNAL_ERROR].toSorted(),
      names.length,
    ]);
  });

  test("names the errors by source and kind, with the folded ones last", () => {
    expect(
      internalErrorRows({
        rows: [
          { source: "github", kind: "gh_network", count: 5 },
          { source: "api", kind: "other", count: 2 },
        ],
        others: { kinds: 4, count: 6 },
      }),
    ).toEqual([
      { id: "github.gh_network", label: "GitHub: gh_network", count: 5 },
      { id: "api.other", label: "API: その他の種類", count: 2 },
      { id: "others", label: "その他（4種類）", count: 6 },
    ]);
  });

  test("names the kinds as the caller asks", () => {
    expect(
      internalErrorRows(
        {
          rows: [{ source: "github", kind: "gh_network", count: 5 }],
          others: null,
        },
        internalErrorKindText,
      ).map(({ label }) => label),
    ).toEqual(["GitHub: 接続できませんでした"]);
  });
});

describe("internalErrorKindText", () => {
  // サーバーが、例外でなく値で返す失敗には、どれにも、画面の名前がある。
  test.each([...RETURNED_FAILURES, UNKNOWN_ERROR_KIND])(
    "says %s in words",
    (kind) => {
      expect(internalErrorKindText(kind)).not.toBe(kind);
    },
  );

  test.each(["SQLiteError SQLITE_BUSY", "toString"])(
    "keeps the name of an exception as it is (%s)",
    (kind) => {
      expect(internalErrorKindText(kind)).toBe(kind);
    },
  );
});
