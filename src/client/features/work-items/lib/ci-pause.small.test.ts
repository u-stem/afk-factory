import { describe, expect, test } from "bun:test";

import type { PauseReason } from "@/client/features/work-items/api/work-items-api";
import {
  isCiPauseReason,
  isResumelessPauseReason,
} from "@/client/features/work-items/lib/ci-pause";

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

describe("isResumelessPauseReason", () => {
  test.each<[string, PauseReason | null, boolean]>([
    ["CI files held", "ci_files_changed", true],
    ["CI exposure", "ci_exposure", true],
    ["waiting for the approval of a setup draft", "draft_approval", true],
    ["a pause by the user", "user", false],
    ["the usage limit", "usage_limit", false],
    ["no pause", null, false],
  ])(
    "tells a pause that a resume does not move on (%s)",
    (_case, reason, expected) => {
      expect(isResumelessPauseReason(reason)).toBe(expected);
    },
  );
});
