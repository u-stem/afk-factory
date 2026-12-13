import { describe, expect, test } from "bun:test";

import {
  REVIEW_ROW_LABELS,
  REVIEW_TILE_LABELS,
  reviewFindingRowLabel,
  reviewWithMustTileLabel,
} from "@/client/features/stats/lib/review-labels";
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
