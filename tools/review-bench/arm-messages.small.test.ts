import { expect, test } from "bun:test";

import { type Finding, reportAnswerSchema } from "./arm-messages";

test("reads a finding of an older commit, which has no depth", () => {
  const finding: Omit<Finding, "depth"> = {
    path: "a.ts",
    line: 1,
    label: "must",
    title: "Title",
    body: "Body",
    checked: [],
  };

  expect(reportAnswerSchema.parse({ findings: [finding] })).toEqual({
    findings: [{ ...finding, depth: null }],
  });
});
