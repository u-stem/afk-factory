import { describe, expect, test } from "bun:test";

import {
  RISK_TIER_LABELS as SERVER_RISK_TIER_LABELS,
  RISK_TIERS as SERVER_RISK_TIERS,
} from "@/server/domain/risk-tier";
import {
  RISK_TIER_KEYS,
  RISK_TIER_LABELS,
  riskLine,
  riskReasonsText,
  type RiskView,
} from "@/shared/risk-tier-text";

const HIGH: RiskView = {
  tier: "high",
  reasons: [
    { reason: "DB の migration を変えた" },
    { reason: "変更が 500 行以上" },
  ],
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

describe("riskReasonsText", () => {
  test("joins the reasons with a slash", () => {
    expect(riskReasonsText(HIGH)).toBe(
      "DB の migration を変えた / 変更が 500 行以上",
    );
  });

  test("is empty when there are no reasons", () => {
    expect(riskReasonsText({ tier: "low", reasons: [] })).toBe("");
  });
});

describe("riskLine", () => {
  test("says the tier and the reasons", () => {
    expect(riskLine(HIGH)).toBe(
      "危険度: 高（DB の migration を変えた / 変更が 500 行以上）",
    );
  });

  test("says only the tier when there are no reasons", () => {
    expect(riskLine({ tier: "low", reasons: [] })).toBe("危険度: 低");
  });
});
