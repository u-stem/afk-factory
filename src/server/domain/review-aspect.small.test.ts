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
    ["security", ".vscode/tasks.json"],
    ["security", ".claude/settings.json"],
    ["security", ".mcp.json"],
    ["security", "src/auth/callback.ts"],
    ["security", "app/sign-in/page.ts"],
    ["security", "src/signIn.ts"],
    ["security", "src/auth0.ts"],
    ["security", "src/access-key.ts"],
    ["migration", "db/migrations/0001_init.sql"],
    ["interface", "src/api/posts.ts"],
    ["interface", "docs/openapi.yaml"],
    ["operation", "Dockerfile"],
    ["operation", "deploy/main.tf"],
    ["operation", ".github/workflows/ci.yml"],
    ["operation", ".github/actions/setup/action.yml"],
  ] as const)("adds %s for %s", (aspect, file) => {
    expect(aspectsOf({ files: [file], sections: null })).toEqual([
      ...ALWAYS,
      aspect,
    ]);
  });

  test.each([
    "src/author.ts",
    "src/run-session.ts",
    "src/sign/in.ts",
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
