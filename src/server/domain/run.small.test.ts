import { describe, expect, test } from "bun:test";

import { branchName } from "@/server/domain/run";
import type { WorkItemKind } from "@/server/domain/work-item";

describe("branchName", () => {
  test.each<[WorkItemKind, number, number, string]>([
    ["feature", 12, 1, "feature/afk-12"],
    ["bug", 13, 1, "fix/afk-13"],
    ["chore", 14, 1, "chore/afk-14"],
    ["feature", 12, 2, "feature/afk-12-2"],
  ])(
    "names the branch (%s #%d, attempt %d)",
    (kind, number, attempt, expected) => {
      expect(branchName(kind, number, attempt)).toBe(expected);
    },
  );
});
