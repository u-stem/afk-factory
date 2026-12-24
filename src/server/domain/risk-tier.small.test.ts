import { describe, expect, test } from "bun:test";

import type { ChangeSummary } from "@/server/domain/change-summary";
import type { ReviewFlagKind } from "@/server/domain/review-flags";
import {
  assessRisk,
  isRiskReasonCode,
  isRiskTier,
  mapRiskGroups,
  RISK_GROUP_KEYS,
  RISK_REASON_CODES,
  RISK_TIER_LABELS,
  RISK_TIERS,
  riskGroupOf,
  type RiskReasonCode,
  riskReasonLabel,
} from "@/server/domain/risk-tier";

function summary(
  flags: readonly ReviewFlagKind[] = [],
  lines = 0,
): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: lines,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: null,
    flags: flags.map((kind) => ({ kind, count: 1 })),
  };
}

describe("RISK_TIERS", () => {
  test("lists the tiers from low to high", () => {
    expect(RISK_TIERS).toEqual(["low", "medium", "high"]);
  });
});

describe("RISK_TIER_LABELS", () => {
  test("names every tier", () => {
    expect(Object.keys(RISK_TIER_LABELS)).toEqual([...RISK_TIERS]);
  });
});

describe("assessRisk", () => {
  test("is low with no reasons for a small change with no flags", () => {
    expect(assessRisk(summary([], 49))).toEqual({ tier: "low", reasons: [] });
  });

  test.each<[Extract<RiskReasonCode, ReviewFlagKind>]>([
    ["migrations"],
    ["dependencies"],
    ["ci_files"],
    ["deploy_config"],
    ["infra_config"],
    ["agent_instructions"],
    ["claude_settings"],
    ["mcp_config"],
    ["factory_config"],
    ["protected_paths"],
    ["test_deleted"],
    ["test_skipped"],
  ])("is high when the flag %s applies", (kind) => {
    expect(assessRisk(summary([kind]))).toEqual({
      tier: "high",
      reasons: [kind],
    });
  });

  test("is high with the size reason from 500 changed lines", () => {
    expect(assessRisk(summary([], 500))).toEqual({
      tier: "high",
      reasons: ["large_change"],
    });
  });

  test("counts the deleted lines in the size", () => {
    expect(
      assessRisk({ ...summary(), addedLines: 300, deletedLines: 200 }),
    ).toEqual({ tier: "high", reasons: ["large_change"] });
  });

  test("is medium with the size reason from 200 to 499 changed lines", () => {
    expect(assessRisk(summary([], 200))).toEqual({
      tier: "medium",
      reasons: ["medium_change"],
    });
  });

  test("is low just under 200 changed lines", () => {
    expect(assessRisk(summary([], 199)).tier).toBe("low");
  });

  test("is medium when only the tooling flag applies", () => {
    expect(assessRisk(summary(["tooling_config"]))).toEqual({
      tier: "medium",
      reasons: ["tooling_config"],
    });
  });

  test("is medium when only the changed test flag applies", () => {
    expect(assessRisk(summary(["test_changed"]))).toEqual({
      tier: "medium",
      reasons: ["test_changed"],
    });
  });

  test("lists every medium reason when the tier is medium", () => {
    expect(assessRisk(summary(["tooling_config"], 300)).reasons).toEqual([
      "tooling_config",
      "medium_change",
    ]);
  });

  test("lists only the reasons of the tier when high applies with medium ones", () => {
    expect(assessRisk(summary(["tooling_config", "migrations"], 300))).toEqual({
      tier: "high",
      reasons: ["migrations"],
    });
  });

  test("lists the high reasons in a fixed order", () => {
    expect(
      assessRisk(summary(["test_deleted", "dependencies", "ci_files"], 600))
        .reasons,
    ).toEqual(["test_deleted", "dependencies", "ci_files", "large_change"]);
  });

  test("ignores the flags that are not about the changed files", () => {
    expect(
      assessRisk(summary(["closing_reference", "unread_commits"])).tier,
    ).toBe("low");
  });
});

describe("RISK_REASON_CODES", () => {
  test("has no number in a code", () => {
    expect(RISK_REASON_CODES.filter((code) => /\d/.test(code))).toEqual([]);
  });
});

describe("isRiskReasonCode", () => {
  test("accepts a code", () => {
    expect(isRiskReasonCode("large_change")).toBe(true);
  });

  test("rejects a flag that does not count toward the tier", () => {
    expect(isRiskReasonCode("closing_reference")).toBe(false);
  });

  test("rejects a code that was renamed", () => {
    expect(isRiskReasonCode("size_500")).toBe(false);
  });
});

describe("isRiskTier", () => {
  test("accepts a tier", () => {
    expect(isRiskTier("medium")).toBe(true);
  });

  test("rejects another value", () => {
    expect(isRiskTier("critical")).toBe(false);
  });
});

describe("riskReasonLabel", () => {
  test("is a short noun label for a flag reason", () => {
    expect(riskReasonLabel("migrations")).toBe("マイグレーション");
  });

  test("is the name of the size bucket for the large change", () => {
    expect(riskReasonLabel("large_change")).toBe("500行以上");
  });

  test("is the name of the size bucket for the medium change", () => {
    expect(riskReasonLabel("medium_change")).toBe("200〜499行");
  });

  test.each(RISK_REASON_CODES)("has a text for %s", (code) => {
    expect(riskReasonLabel(code).length).toBeGreaterThan(0);
  });
});

describe("RISK_GROUP_KEYS", () => {
  test("lists the tiers from low to high and ends with unrecorded", () => {
    expect(RISK_GROUP_KEYS).toEqual(["low", "medium", "high", "unrecorded"]);
  });
});

describe("riskGroupOf", () => {
  test("is the tier itself", () => {
    expect(riskGroupOf("medium")).toBe("medium");
  });

  test("is unrecorded when no tier was recorded", () => {
    expect(riskGroupOf(null)).toBe("unrecorded");
  });
});

describe("mapRiskGroups", () => {
  test("makes a value for every group", () => {
    expect(mapRiskGroups((key) => key.length)).toEqual({
      low: 3,
      medium: 6,
      high: 4,
      unrecorded: 10,
    });
  });
});
