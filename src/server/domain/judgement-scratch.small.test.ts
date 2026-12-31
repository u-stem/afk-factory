import { describe, expect, test } from "bun:test";

import { CI_DIAGNOSIS_LIMITS } from "@/server/domain/ci-failure-cause";
import { OVERVIEW_LIMITS } from "@/server/domain/design-overview";
import { BRIEF_LIMITS } from "@/server/domain/input-brief";
import { ITEM_OVERVIEW_LIMITS } from "@/server/domain/item-overview";
import {
  JUDGEMENT_SCRATCH_STALE_MARGIN,
  JUDGEMENT_SCRATCH_STALE_MS,
} from "@/server/domain/judgement-scratch";

describe("the stale bound of the scratch folders", () => {
  test.each([
    ["the cause of a failed CI", CI_DIAGNOSIS_LIMITS.timeoutMs],
    ["the overview of a design", OVERVIEW_LIMITS.capMs],
    ["the brief of an input request", BRIEF_LIMITS.timeoutMs],
    ["the overview of a description", ITEM_OVERVIEW_LIMITS.timeoutMs],
  ])("is far above the time that %s may take", (_name, timeoutMs) => {
    expect(timeoutMs * JUDGEMENT_SCRATCH_STALE_MARGIN).toBeLessThanOrEqual(
      JUDGEMENT_SCRATCH_STALE_MS,
    );
  });
});
