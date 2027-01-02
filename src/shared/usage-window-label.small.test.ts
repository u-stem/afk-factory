import { describe, expect, test } from "bun:test";

import { usageWindowLabel } from "@/shared/usage-window-label";

describe("usageWindowLabel", () => {
  test.each([
    ["five_hour", "5時間の枠"],
    ["seven_day", "週の枠"],
    ["seven_day_opus", "週の枠（opus）"],
    ["seven_day_sonnet_4", "週の枠（sonnet_4）"],
    ["codex_five_hour", "Codex の5時間の枠"],
    ["codex_seven_day", "Codex の週の枠"],
    ["codex_15_minutes", "Codex の別の枠"],
  ])("names the window (%s)", (key, label) => {
    expect(usageWindowLabel(key)).toBe(label);
  });

  test.each([
    ["overage", "overage"],
    ["seven_days", "seven_days"],
    ["seven_day_", "seven_day_"],
  ])("falls back to the raw name (%s)", (key, label) => {
    expect(usageWindowLabel(key)).toBe(label);
  });
});
