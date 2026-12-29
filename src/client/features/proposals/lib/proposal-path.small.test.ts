import { describe, expect, test } from "bun:test";

import {
  defectPath,
  parseProposalNumber,
  proposalPath,
  PROPOSALS_SCREEN,
} from "@/client/features/proposals/lib/proposal-path";

test("names the list and its path", () => {
  expect(PROPOSALS_SCREEN).toEqual({ title: "提案", href: "/proposals" });
});

test("puts the number of a proposal after the path of the list", () => {
  expect(proposalPath(13)).toBe("/proposals/13");
});

test("puts a defect under the path of the list, apart from the proposals", () => {
  expect(defectPath(3)).toBe("/proposals/defects/3");
});

describe("parseProposalNumber", () => {
  test("reads a number", () => {
    expect(parseProposalNumber("13")).toBe(13);
  });

  test.each(["0", "03", "-1", "1.5", "a", "", "1e3", "1234567890123456"])(
    "refuses %p",
    (value) => {
      expect(parseProposalNumber(value)).toBeUndefined();
    },
  );
});
