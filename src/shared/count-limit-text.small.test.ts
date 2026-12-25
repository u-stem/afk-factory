import { describe, expect, test } from "bun:test";

import {
  countLimitChangedText,
  countLimitHistoryLabels,
} from "@/shared/count-limit-text";
import { COUNT_LIMIT_DEFAULTS } from "@/shared/count-limits.test-support";

describe("countLimitChangedText", () => {
  test("says nothing while the limit is the default", () => {
    expect(
      countLimitChangedText(
        "findingFixLimit",
        COUNT_LIMIT_DEFAULTS,
        COUNT_LIMIT_DEFAULTS,
      ),
    ).toBeUndefined();
  });

  test.each([
    ["findingFixLimit", "既定から変更（既定は3回）"],
    ["mcpOpenItemLimit", "既定から変更（既定は20件）"],
  ] as const)("tells the default of %s in its unit", (key, text) => {
    expect(
      countLimitChangedText(
        key,
        { ...COUNT_LIMIT_DEFAULTS, [key]: 5 },
        COUNT_LIMIT_DEFAULTS,
      ),
    ).toBe(text);
  });
});

describe("countLimitHistoryLabels", () => {
  test("names every limit differently", () => {
    const labels = Object.values(countLimitHistoryLabels());

    expect(new Set(labels).size).toBe(Object.keys(COUNT_LIMIT_DEFAULTS).length);
  });
});
