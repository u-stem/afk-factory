import { describe, expect, test } from "bun:test";

import { initialApproval } from "@/client/features/products/lib/preparation-approval";
import type { ApprovalConfig } from "@/shared/api-types";

const CONFIG: ApprovalConfig = {
  setup: ["bun install"],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [".github/**"],
};

const DRAFT = {
  setup: [{ run: "bun install", source: null, reason: "r", edited: false }],
  checks: [
    { name: "test", run: "bun test", source: null, reason: "r", edited: false },
  ],
  prTemplate: ".github/pull_request_template.md",
  protectedPaths: ["docs/**"],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

describe("initialApproval", () => {
  test("starts from the saved approval", () => {
    const preparation = {
      kind: "awaiting_approval" as const,
      id: "p",
      version: 2,
      draft: DRAFT,
      approval: CONFIG,
      notice: null,
    };

    expect(initialApproval(preparation)).toEqual(CONFIG);
  });

  test("starts from the draft without a saved approval", () => {
    const preparation = {
      kind: "awaiting_approval" as const,
      id: "p",
      version: 2,
      draft: DRAFT,
      approval: null,
      notice: null,
    };

    expect(initialApproval(preparation)).toEqual({
      setup: ["bun install"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: ".github/pull_request_template.md",
      protectedPaths: ["docs/**"],
    });
  });
});
