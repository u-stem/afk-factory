import { describe, expect, test } from "bun:test";

import {
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_SIZE_KEYS,
  changeFlagGroupOf,
  changeSizeKeyOf,
  isLargeChange,
  LARGE_CHANGE_LINES,
  mapChangeFlagGroups,
  mapChangeSizes,
  mapReviewFlagKinds,
} from "@/server/domain/change-size";
import type { ChangeSummary } from "@/server/domain/change-summary";
import { REVIEW_FLAG_KINDS } from "@/server/domain/review-flags";

function summary(overrides: Partial<ChangeSummary> = {}): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: 0,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: null,
    flags: [],
    ...overrides,
  };
}

describe("CHANGE_SIZE_KEYS", () => {
  test("lists the sizes from small to large and ends with unrecorded", () => {
    expect(CHANGE_SIZE_KEYS).toEqual([
      "under_50",
      "50_to_199",
      "200_to_499",
      "500_or_more",
      "unrecorded",
    ]);
  });
});

describe("changeSizeKeyOf", () => {
  test.each([
    [0, 0, "under_50"],
    [49, 0, "under_50"],
    [50, 0, "50_to_199"],
    [199, 0, "50_to_199"],
    [200, 0, "200_to_499"],
    [499, 0, "200_to_499"],
    [500, 0, "500_or_more"],
    [10_000, 0, "500_or_more"],
  ] as const)(
    "puts %d added and %d deleted lines in %s",
    (addedLines, deletedLines, key) => {
      expect(changeSizeKeyOf(summary({ addedLines, deletedLines }))).toBe(key);
    },
  );

  test("adds the deleted lines to the added lines", () => {
    expect(changeSizeKeyOf(summary({ addedLines: 30, deletedLines: 20 }))).toBe(
      "50_to_199",
    );
  });

  test("does not count the files whose lines were not counted", () => {
    expect(changeSizeKeyOf(summary({ binaryFileCount: 40 }))).toBe("under_50");
  });

  test("puts a change without a summary in unrecorded", () => {
    expect(changeSizeKeyOf(null)).toBe("unrecorded");
  });
});

describe("isLargeChange", () => {
  test("starts at 300 lines", () => {
    expect(LARGE_CHANGE_LINES).toBe(300);
  });

  test.each([
    [299, false],
    [300, true],
  ])("answers for %d lines of product code: %p", (productionLines, large) => {
    expect(isLargeChange(productionLines)).toBe(large);
  });

  test("does not call a change large when its lines were not recorded", () => {
    expect(isLargeChange(null)).toBe(false);
  });
});

describe("CHANGE_FLAG_GROUP_KEYS", () => {
  test("lists flagged, unflagged and unrecorded", () => {
    expect(CHANGE_FLAG_GROUP_KEYS).toEqual([
      "flagged",
      "unflagged",
      "unrecorded",
    ]);
  });
});

describe("changeFlagGroupOf", () => {
  test("calls a change with one kind of flag flagged", () => {
    expect(
      changeFlagGroupOf(summary({ flags: [{ kind: "ci_files", count: 1 }] })),
    ).toBe("flagged");
  });

  test("calls a change without a flag unflagged", () => {
    expect(changeFlagGroupOf(summary())).toBe("unflagged");
  });

  test("puts a change without a summary in unrecorded", () => {
    expect(changeFlagGroupOf(null)).toBe("unrecorded");
  });
});

describe("mapChangeSizes", () => {
  test("makes a value for every size, in the order of the keys", () => {
    expect(Object.keys(mapChangeSizes((key) => key))).toEqual([
      ...CHANGE_SIZE_KEYS,
    ]);
  });
});

describe("mapChangeFlagGroups", () => {
  test("makes a value for every group, in the order of the keys", () => {
    expect(Object.keys(mapChangeFlagGroups((key) => key))).toEqual([
      ...CHANGE_FLAG_GROUP_KEYS,
    ]);
  });
});

describe("mapReviewFlagKinds", () => {
  test("makes a value for every kind of flag, in the order of the kinds", () => {
    expect(Object.keys(mapReviewFlagKinds((kind) => kind))).toEqual([
      ...REVIEW_FLAG_KINDS,
    ]);
  });
});
