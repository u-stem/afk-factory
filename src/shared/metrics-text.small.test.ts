import { describe, expect, test } from "bun:test";

import {
  CHANGE_FLAG_GROUP_KEYS as SERVER_FLAG_GROUPS,
  CHANGE_SIZE_KEYS as SERVER_SIZES,
} from "@/server/domain/change-size";
import { REVIEW_FLAG_KINDS } from "@/server/domain/review-flags";
import {
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_FLAG_GROUP_LABELS,
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_FLAG_KINDS,
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  CHANGE_TABLE_TITLES,
  closeReasonRowLabel,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  REVIEW_METRIC_LABELS,
  reviewWithMustLabel,
} from "@/shared/metrics-text";

describe("METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("METRIC_NONE_TEXT", () => {
  test("is the dash used for numbers that cannot be given", () => {
    expect(METRIC_NONE_TEXT).toBe("—");
  });
});

describe("closeReasonRowLabel", () => {
  test("puts the reason after the name of the close reasons", () => {
    expect(closeReasonRowLabel("方針違い")).toBe("閉じた理由: 方針違い");
  });
});

describe("REVIEW_METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(REVIEW_METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("reviewWithMustLabel", () => {
  test("names the ratio of the reviews that have a must finding", () => {
    expect(reviewWithMustLabel()).toBe("MUST のあるレビューの割合");
  });
});

describe("CHANGE_SIZE_KEYS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(CHANGE_SIZE_KEYS).toEqual([...SERVER_SIZES]);
  });
});

describe("CHANGE_SIZE_LABELS", () => {
  test("gives every size its own label", () => {
    const labels = CHANGE_SIZE_KEYS.map((key) => CHANGE_SIZE_LABELS[key]);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("CHANGE_FLAG_GROUP_KEYS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(CHANGE_FLAG_GROUP_KEYS).toEqual([...SERVER_FLAG_GROUPS]);
  });
});

describe("CHANGE_FLAG_GROUP_LABELS", () => {
  test("gives every group its own label", () => {
    const labels = CHANGE_FLAG_GROUP_KEYS.map(
      (key) => CHANGE_FLAG_GROUP_LABELS[key],
    );
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("CHANGE_FLAG_KINDS", () => {
  test("is the same list, in the same order, as the server's", () => {
    expect(CHANGE_FLAG_KINDS).toEqual([...REVIEW_FLAG_KINDS]);
  });
});

describe("CHANGE_FLAG_KIND_LABELS", () => {
  test("gives every kind its own label", () => {
    const labels = CHANGE_FLAG_KINDS.map(
      (kind) => CHANGE_FLAG_KIND_LABELS[kind],
    );
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("CHANGE_TABLE_TITLES", () => {
  test("gives every table its own title", () => {
    const titles = Object.values(CHANGE_TABLE_TITLES);
    expect(new Set(titles).size).toBe(titles.length);
  });
});
