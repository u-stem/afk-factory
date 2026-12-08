import { describe, expect, test } from "bun:test";

import type { PauseReason } from "@/client/features/work-items/api/work-items-api";
import { isCiPauseReason } from "@/client/features/work-items/lib/ci-pause";

describe("isCiPauseReason", () => {
  test.each<[string, PauseReason | null, boolean]>([
    ["CI files held", "ci_files_changed", true],
    ["CI exposure", "ci_exposure", true],
    ["a pause by the user", "user", false],
    ["the usage limit", "usage_limit", false],
    ["no pause", null, false],
  ])("tells a pause by the CI checks (%s)", (_case, reason, expected) => {
    expect(isCiPauseReason(reason)).toBe(expected);
  });
});
