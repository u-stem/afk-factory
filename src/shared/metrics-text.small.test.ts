import { describe, expect, test } from "bun:test";

import {
  CHANGE_FLAG_GROUP_KEYS as SERVER_FLAG_GROUPS,
  CHANGE_SIZE_KEYS as SERVER_SIZES,
} from "@/server/domain/change-size";
import { PRE_PR_RESULT_KEYS as SERVER_PRE_PR_RESULT_KEYS } from "@/server/domain/metrics";
import { AUDIT_ASPECT_KEYS } from "@/server/domain/metrics-aspects";
import {
  PRE_PR_REVIEW_FAILURE_REASONS as SERVER_FAILURE_REASONS,
  PRE_PR_REVIEW_SKIP_REASONS as SERVER_SKIP_REASONS,
} from "@/server/domain/pre-pr-review";
import { REVIEW_FLAG_KINDS } from "@/server/domain/review-flags";
import { RISK_GROUP_KEYS as SERVER_RISK_GROUPS } from "@/server/domain/risk-tier";
import {
  ASPECT_ROWS,
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_FLAG_GROUP_LABELS,
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_FLAG_KINDS,
  CHANGE_RISK_KEYS,
  CHANGE_RISK_LABELS,
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  CHANGE_TABLE_TITLES,
  closeReasonRowLabel,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  MODEL_CALL_TEXT,
  modelCallCoverageText,
  modelCallEmptyText,
  modelCallOthersLabel,
  PRE_PR_AGREEMENT_ROWS,
  PRE_PR_FAILURE_REASONS,
  PRE_PR_REASON_LABELS,
  PRE_PR_RESULT_KEYS,
  PRE_PR_RESULT_LABELS,
  PRE_PR_REVIEW_METRIC_LABELS,
  PRE_PR_SKIP_REASONS,
  prePrReasonRowLabel,
  prePrReviewFindingLabel,
  prePrReviewWithMustLabel,
  REVIEW_METRIC_LABELS,
  reviewWithMustLabel,
} from "@/shared/metrics-text";

describe("METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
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

describe("PRE_PR_AGREEMENT_ROWS", () => {
  test("names each cell so that it reads on its own", () => {
    expect(PRE_PR_AGREEMENT_ROWS.map((one) => one.label)).toEqual([
      "PR 前も PR 後も MUST あり",
      "PR 前だけ MUST あり",
      "PR 後だけ MUST あり",
      "PR 前も PR 後も MUST なし",
    ]);
  });

  test("lists the cells in the order of the 2x2 table", () => {
    expect(PRE_PR_AGREEMENT_ROWS.map((one) => one.cell)).toEqual([
      "bothMust",
      "preOnlyMust",
      "postOnlyMust",
      "neitherMust",
    ]);
  });
});

describe("CHANGE_RISK_KEYS", () => {
  test("has the groups of the server in the same order", () => {
    expect(CHANGE_RISK_KEYS).toEqual([...SERVER_RISK_GROUPS]);
  });
});

describe("CHANGE_RISK_LABELS", () => {
  test("names the tiers, then the group without a record", () => {
    expect(CHANGE_RISK_KEYS.map((key) => CHANGE_RISK_LABELS[key])).toEqual([
      "低",
      "中",
      "高",
      "記録なし",
    ]);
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
    expect(modelCallOthersLabel(12)).toBe("そのほか12件");
  });
});

describe("ASPECT_ROWS", () => {
  test("has the keys of the server in the same order", () => {
    expect(ASPECT_ROWS.map(({ key }) => key)).toEqual([...AUDIT_ASPECT_KEYS]);
  });
});
