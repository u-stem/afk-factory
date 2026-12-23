import { describe, expect, test } from "bun:test";

import {
  DECIDER_LABELS,
  REVISED_BY_HUMAN_LABEL,
} from "@/server/domain/pr-omissions";
import {
  OMISSION_DECIDER_TEXTS,
  omissionCountText,
} from "@/shared/issue-leftover-text";

// 層の規則で、`shared` は server の値を import できない。写した文が、PR の本文の文と食い違っていないかを、ここで突き合わせる。
describe("OMISSION_DECIDER_TEXTS", () => {
  test("agrees with the text of the pull request", () => {
    expect(OMISSION_DECIDER_TEXTS).toMatchObject({
      ...DECIDER_LABELS,
      human_request: REVISED_BY_HUMAN_LABEL,
    });
  });
});

describe("omissionCountText", () => {
  test.each([
    [
      "the number of the parts",
      {
        kind: "listed",
        parts: [{ part: "Sorting", reason: null, decidedBy: "agent" }],
      },
      "1件",
    ],
    ["that nothing was left out", { kind: "listed", parts: [] }, "なし"],
    ["that the parts are unknown", { kind: "unknown" }, "確かめられません"],
  ] as const)("tells %s", (_case, omissions, expected) => {
    expect(omissionCountText(omissions)).toBe(expected);
  });
});
