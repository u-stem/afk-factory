import { describe, expect, test } from "bun:test";

import {
  FINDING_OUTCOME_ROW_LABELS,
  REVIEW_ROW_LABELS,
  REVIEW_TILE_LABELS,
  reviewFindingRowLabel,
  reviewWithMustTileLabel,
} from "@/client/features/stats/lib/review-labels";
import { FINDING_OUTCOME_LABELS } from "@/shared/finding-fix-text";
import { REVIEW_METRIC_LABELS } from "@/shared/metrics-text";

describe("REVIEW_ROW_LABELS", () => {
  test("never repeats a name the afkctl table shares", () => {
    const shared = new Set<string>(Object.values(REVIEW_METRIC_LABELS));
    const own = Object.values(REVIEW_ROW_LABELS);
    expect(own.filter((label) => shared.has(label))).toEqual([]);
  });

  test("gives every number its own label", () => {
    const labels = Object.values(REVIEW_ROW_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("reviewFindingRowLabel", () => {
  test("puts the mark before the word for findings", () => {
    expect(reviewFindingRowLabel("nits")).toBe("NITS の指摘");
  });
});

describe("REVIEW_TILE_LABELS", () => {
  test("never repeats a name the afkctl table shares", () => {
    const shared = new Set<string>(Object.values(REVIEW_METRIC_LABELS));
    const own = [
      ...Object.values(REVIEW_TILE_LABELS),
      reviewWithMustTileLabel(),
    ];
    expect(own.filter((label) => shared.has(label))).toEqual([]);
  });
});

describe("reviewWithMustTileLabel", () => {
  test("names the reviews with a MUST without saying ratio", () => {
    expect(reviewWithMustTileLabel()).toBe("MUST のあるレビュー");
  });
});

describe("FINDING_OUTCOME_ROW_LABELS", () => {
  test.each(["fixed", "declined", "answered", "failed", "fixing"] as const)(
    "starts the name of %s with the name the afkctl table uses",
    (outcome) => {
      expect(
        FINDING_OUTCOME_ROW_LABELS[outcome].startsWith(
          FINDING_OUTCOME_LABELS[outcome],
        ),
      ).toBe(true);
    },
  );

  test("ends every name with the noun for findings", () => {
    expect(
      Object.values(FINDING_OUTCOME_ROW_LABELS).filter(
        (label) => !label.endsWith("指摘"),
      ),
    ).toEqual([]);
  });
});
