import { describe, expect, test } from "bun:test";

import type { WorkspaceUsage } from "@/client/features/data-location/lib/data-location-text";
import { settleWorkspaceUsage } from "@/client/features/data-location/lib/workspace-usage-state";

const MEASURING: WorkspaceUsage = { kind: "measuring" };

describe("settleWorkspaceUsage", () => {
  test("moves from measuring to the bytes that came", () => {
    expect(settleWorkspaceUsage(MEASURING, 4_400_000_000, false)).toEqual({
      kind: "measured",
      bytes: 4_400_000_000,
    });
  });

  test("moves from measuring to measured with no bytes when it could not be measured", () => {
    expect(settleWorkspaceUsage(MEASURING, null, false)).toEqual({
      kind: "measured",
      bytes: null,
    });
  });

  test("keeps the state when the page was left", () => {
    expect(settleWorkspaceUsage(MEASURING, 4_400_000_000, true)).toBe(
      MEASURING,
    );
  });
});
