import { describe, expect, test } from "bun:test";

import { FINDING_OUTCOMES as SERVER_FINDING_OUTCOMES } from "@/server/domain/metrics";
import {
  FINDING_FIX_LABELS,
  FINDING_OUTCOME_LABELS,
  FINDING_OUTCOMES,
} from "@/shared/finding-fix-text";

describe("FINDING_OUTCOMES", () => {
  test("matches the outcomes of the server in the same order", () => {
    expect(FINDING_OUTCOMES).toEqual([...SERVER_FINDING_OUTCOMES]);
  });
});

describe("FINDING_OUTCOME_LABELS", () => {
  test.each(Object.entries(FINDING_FIX_LABELS))(
    "names the %s outcome as the finding state does",
    (status, label) => {
      expect(Object.entries(FINDING_OUTCOME_LABELS)).toContainEqual([
        status,
        label,
      ]);
    },
  );

  test("names the outcome that has no state", () => {
    expect(FINDING_OUTCOME_LABELS.undetermined).toBe("状態なし");
  });
});
