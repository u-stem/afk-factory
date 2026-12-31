import { describe, expect, test } from "bun:test";

import type { RunPhase, WorkItemKind } from "@/shared/api-types";
import { launchLabelOf } from "@/shared/launch-label";

describe("launchLabelOf", () => {
  test.each<[RunPhase, string]>([
    ["preparing", "準備"],
    ["implementing", "実装"],
    ["verifying", "検証"],
    ["fixing", "直し"],
    ["publishing", "PR"],
    ["reporting", "報告"],
  ])("names %s for a feature", (phase, label) => {
    expect(launchLabelOf(phase, "feature")).toBe(label);
  });

  test("names the implementing phase of an investigation 調査", () => {
    expect(launchLabelOf("implementing", "investigation")).toBe("調査");
  });

  test("names the implementing phase of a review レビュー", () => {
    expect(launchLabelOf("implementing", "review")).toBe("レビュー");
  });

  test("does not add a count to the fixing phase", () => {
    expect(launchLabelOf("fixing", "bug")).toBe("直し");
  });

  test("names a launch without a label 起動", () => {
    expect(launchLabelOf(null, "feature")).toBe("起動");
  });

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch of the review before the pull request PR 前のレビュー for a %s",
    (kind) => {
      expect(launchLabelOf("pre_reviewing", kind)).toBe("PR 前のレビュー");
    },
  );

  test.each<WorkItemKind>(["feature", "bug"])(
    "names the launch that refutes the design 設計の反証 for a %s",
    (kind) => {
      expect(launchLabelOf("refuting_design", kind)).toBe("設計の反証");
    },
  );

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch that checks the claims of the body 本文の確認 for a %s",
    (kind) => {
      expect(launchLabelOf("claim_checking", kind)).toBe("本文の確認");
    },
  );

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch that fixes the findings of the review before the pull request 指摘の直し for a %s",
    (kind) => {
      expect(launchLabelOf("fixing_findings", kind)).toBe("指摘の直し");
    },
  );

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch that writes the replies 回答 for a %s",
    (kind) => {
      expect(launchLabelOf("replying", kind)).toBe("回答");
    },
  );

  test.each<WorkItemKind>(["feature", "bug"])(
    "names the launch that draws the mockup of the design 画面のモックアップ for a %s",
    (kind) => {
      expect(launchLabelOf("drawing_mockup", kind)).toBe("画面のモックアップ");
    },
  );

  test("names the launch that draws the overview of the design 設計の要点", () => {
    expect(launchLabelOf("drawing_overview", "feature")).toBe("設計の要点");
  });
});
