import { describe, expect, test } from "bun:test";

import type { RiskAssessment } from "@/server/domain/risk-tier";
import {
  parseStoredRisk,
  stringifyRiskReasons,
} from "@/server/infrastructure/risk-assessment";

const HIGH: RiskAssessment = {
  tier: "high",
  reasons: ["migrations", "size_500"],
};

describe("parseStoredRisk", () => {
  test("reports that nothing is stored for NULL columns", () => {
    expect(parseStoredRisk(null, null)).toEqual({ kind: "none" });
  });

  test("reads back an assessment that was stored", () => {
    expect(
      parseStoredRisk(HIGH.tier, stringifyRiskReasons(HIGH.reasons)),
    ).toEqual({ kind: "risk", risk: HIGH });
  });

  test("reads a tier with no reasons", () => {
    expect(parseStoredRisk("low", "[]")).toEqual({
      kind: "risk",
      risk: { tier: "low", reasons: [] },
    });
  });

  test.each([
    ["an unknown tier", "critical", "[]"],
    ["a tier without reasons", "high", null],
    ["reasons without a tier", null, "[]"],
    ["reasons that are not JSON", "high", "["],
    ["reasons that are not an array", "high", "{}"],
    ["an unknown reason", "high", JSON.stringify(["other"])],
  ])("reports a stored value as unreadable (%s)", (_case, tier, reasons) => {
    expect(parseStoredRisk(tier, reasons)).toEqual({ kind: "unreadable" });
  });
});
