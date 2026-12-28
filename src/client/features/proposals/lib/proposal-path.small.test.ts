import { describe, expect, test } from "bun:test";

import {
  parseProposalNumber,
  proposalPath,
  PROPOSALS_SCREEN,
} from "@/client/features/proposals/lib/proposal-path";

test("names the list and its path", () => {
  expect(PROPOSALS_SCREEN).toEqual({ title: "改善案", href: "/proposals" });
});

test("puts the number of a proposal after the path of the list", () => {
  expect(proposalPath(13)).toBe("/proposals/13");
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
