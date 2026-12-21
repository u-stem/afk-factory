import { describe, expect, test } from "bun:test";

import {
  isRiskReasonCode,
  RISK_TIER_LABELS as SERVER_RISK_TIER_LABELS,
  RISK_TIERS as SERVER_RISK_TIERS,
  riskReasonLabel,
} from "@/server/domain/risk-tier";
import {
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_SIZE_LABELS,
} from "@/shared/metrics-text";
import {
  autoReviewLine,
  RISK_TIER_KEYS,
  RISK_TIER_LABELS,
  riskLine,
  riskReasonsText,
  type RiskView,
} from "@/shared/risk-tier-text";

const HIGH: RiskView = {
  tier: "high",
  reasons: [{ reason: "マイグレーション" }, { reason: "500行以上" }],
};

describe("RISK_TIER_KEYS", () => {
  test("has the tiers of the server in the same order", () => {
    expect(RISK_TIER_KEYS).toEqual([...SERVER_RISK_TIERS]);
  });
});

describe("RISK_TIER_LABELS", () => {
  test("has the words that the server writes in the pull request", () => {
    expect(RISK_TIER_LABELS).toEqual(SERVER_RISK_TIER_LABELS);
  });
});

describe("the names of the reasons", () => {
  test.each(
    Object.entries(CHANGE_FLAG_KIND_LABELS).flatMap(([kind, label]) =>
      isRiskReasonCode(kind) ? [[kind, label] as const] : [],
    ),
  )("are the names of the rows of the flag table (%s)", (kind, label) => {
    expect(riskReasonLabel(kind)).toBe(label);
  });

  test("are the names of the size rows for the large change", () => {
    expect(riskReasonLabel("large_change")).toBe(
      CHANGE_SIZE_LABELS["500_or_more"],
    );
  });

  test("are the names of the size rows for the medium change", () => {
    expect(riskReasonLabel("medium_change")).toBe(
      CHANGE_SIZE_LABELS["200_to_499"],
    );
  });
});

describe("riskReasonsText", () => {
  test("joins the reasons with a comma", () => {
    expect(riskReasonsText(HIGH)).toBe("マイグレーション、500行以上");
  });

  test("is empty when there are no reasons", () => {
    expect(riskReasonsText({ tier: "low", reasons: [] })).toBe("");
  });
});

describe("riskLine", () => {
  test("says the tier and the reasons", () => {
    expect(riskLine(HIGH)).toBe("危険度: 高（マイグレーション、500行以上）");
  });

  test("says only the tier when there are no reasons", () => {
    expect(riskLine({ tier: "low", reasons: [] })).toBe("危険度: 低");
  });
});

describe("autoReviewLine", () => {
  test("says that the review was requested and why", () => {
    expect(
      autoReviewLine({
        reasons: [{ reason: "危険度が高" }, { reason: "200行以上" }],
      }),
    ).toBe("PR 後のレビューを自動で依頼（危険度が高、200行以上）");
  });
});
