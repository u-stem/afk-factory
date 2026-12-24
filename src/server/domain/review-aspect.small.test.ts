import { describe, expect, test } from "bun:test";

import {
  aspectsOf,
  isReviewAspect,
  REVIEW_ASPECTS,
} from "@/server/domain/review-aspect";

const ALWAYS = ["acceptance", "impact"] as const;

describe("aspectsOf", () => {
  test("has only the two that always apply for a change that touches nothing special", () => {
    expect(aspectsOf({ files: ["src/total.ts"], sections: null })).toEqual(
      ALWAYS,
    );
  });

  test.each([
    ["ui", "src/list.tsx"],
    ["security", "src/server/checkPermission.ts"],
    ["security", "src/auth/callback.ts"],
    ["migration", "db/migrations/0001_init.sql"],
    ["interface", "src/api/posts.ts"],
    ["interface", "docs/openapi.yaml"],
    ["operation", "Dockerfile"],
    ["operation", "deploy/main.tf"],
  ] as const)("adds %s for %s", (aspect, file) => {
    expect(aspectsOf({ files: [file], sections: null })).toEqual([
      ...ALWAYS,
      aspect,
    ]);
  });

  test.each([
    "src/author.ts",
    "src/run-session.ts",
    "tests/list.test.tsx",
    "docs/ui/list.md",
  ])("adds nothing for %s", (file) => {
    expect(aspectsOf({ files: [file], sections: null })).toEqual(ALWAYS);
  });

  test("adds the design and the aspects of its sections, in order and once each", () => {
    expect(
      aspectsOf({
        files: ["src/list.tsx"],
        sections: ["screen", "data", "flow", "migration", "operation", "test"],
      }),
    ).toEqual([...ALWAYS, "design", "ui", "migration", "operation"]);
  });

  test("adds the design even when none of its sections applies", () => {
    expect(aspectsOf({ files: [], sections: [] })).toEqual([
      ...ALWAYS,
      "design",
    ]);
  });
});

describe("isReviewAspect", () => {
  test("tells the ids from other words", () => {
    expect([...REVIEW_ASPECTS, "speed"].filter(isReviewAspect)).toEqual([
      ...REVIEW_ASPECTS,
    ]);
  });
});
