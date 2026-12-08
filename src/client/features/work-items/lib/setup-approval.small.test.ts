import { describe, expect, test } from "bun:test";

import { setupApprovalSnapshot } from "@/client/features/work-items/lib/setup-approval";
import type { RunSetup } from "@/shared/api-types";

const DRAFT: RunSetup["draft"] = {
  setup: [{ run: "bun install", source: null, reason: "r", edited: false }],
  checks: [
    { name: "test", run: "bun test", source: null, reason: "r", edited: true },
  ],
  prTemplate: ".github/pull_request_template.md",
  protectedPaths: ["infra/**"],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: { text: "# x", included: true },
};

function setupOf(draft: RunSetup["draft"]): RunSetup {
  return { version: 3, approved: false, draft, notice: null };
}

describe("setupApprovalSnapshot", () => {
  test("points the approval at the run and the version that were shown", () => {
    expect(setupApprovalSnapshot("run-1", setupOf(DRAFT)).shown).toEqual({
      preparationId: "run-1",
      version: 3,
    });
  });

  test("starts from the commands that were shown", () => {
    expect(setupApprovalSnapshot("run-1", setupOf(DRAFT)).initial).toEqual({
      setup: ["bun install"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: ".github/pull_request_template.md",
      protectedPaths: ["infra/**"],
    });
  });

  test("starts with the CLAUDE.md switch the draft chose", () => {
    const draft = { ...DRAFT, claudeMd: { text: "# x", included: false } };

    expect(setupApprovalSnapshot("run-1", setupOf(draft)).claudeMd).toBe(false);
  });

  test("has no CLAUDE.md switch when the draft has none", () => {
    const draft = { ...DRAFT, claudeMd: null };

    expect(setupApprovalSnapshot("run-1", setupOf(draft)).claudeMd).toBeNull();
  });
});
