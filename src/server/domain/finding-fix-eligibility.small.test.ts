import { describe, expect, test } from "bun:test";

import {
  findingDeclineReason,
  findingStateReason,
  findingSwitchReason,
} from "@/server/domain/finding-fix-eligibility";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);

const SWITCHES = { findingFixOn: true, reviewOn: true, labelPresent: true };
const STATE = {
  reviewedHeadSha: HEAD,
  head: HEAD,
  approved: false,
  autoMerge: false,
};

describe("findingSwitchReason", () => {
  test("has no reason when both switches are on and the label is verified", () => {
    expect(findingSwitchReason(SWITCHES)).toBeUndefined();
  });

  test("names the switch of the automatic fix when it is off", () => {
    expect(findingSwitchReason({ ...SWITCHES, findingFixOn: false })).toBe(
      "finding_fix_off",
    );
  });

  test("names the switch of the review when it is off", () => {
    expect(findingSwitchReason({ ...SWITCHES, reviewOn: false })).toBe(
      "review_off",
    );
  });

  test("names the label when it is not verified", () => {
    expect(findingSwitchReason({ ...SWITCHES, labelPresent: false })).toBe(
      "label_unverified",
    );
  });

  test("names the switch of the automatic fix first when all three hold", () => {
    expect(
      findingSwitchReason({
        findingFixOn: false,
        reviewOn: false,
        labelPresent: false,
      }),
    ).toBe("finding_fix_off");
  });
});

describe("findingStateReason", () => {
  test("has no reason when the head is the reviewed one and the pull request is safe", () => {
    expect(findingStateReason(STATE)).toBeUndefined();
  });

  test("names the head when it moved after the review", () => {
    expect(findingStateReason({ ...STATE, head: OTHER })).toBe("head_moved");
  });

  test("names the head when it is not known", () => {
    expect(findingStateReason({ ...STATE, head: undefined })).toBe(
      "head_moved",
    );
  });

  test("names the approval when the pull request is approved", () => {
    expect(findingStateReason({ ...STATE, approved: true })).toBe("approved");
  });

  test("names the approval when it could not be read", () => {
    expect(findingStateReason({ ...STATE, approved: null })).toBe("approved");
  });

  test("names the auto-merge when it is set", () => {
    expect(findingStateReason({ ...STATE, autoMerge: true })).toBe(
      "auto_merge",
    );
  });

  test("names the auto-merge when it could not be read", () => {
    expect(findingStateReason({ ...STATE, autoMerge: null })).toBe(
      "auto_merge",
    );
  });

  test("names the head first when the head moved and the pull request is approved", () => {
    expect(findingStateReason({ ...STATE, head: OTHER, approved: true })).toBe(
      "head_moved",
    );
  });
});

describe("findingDeclineReason", () => {
  test("has no reason when every condition holds", () => {
    expect(findingDeclineReason({ ...SWITCHES, ...STATE })).toBeUndefined();
  });

  test("names a switch before the state", () => {
    expect(
      findingDeclineReason({
        ...SWITCHES,
        ...STATE,
        findingFixOn: false,
        head: OTHER,
      }),
    ).toBe("finding_fix_off");
  });

  test("names the state when the switches are fine", () => {
    expect(
      findingDeclineReason({ ...SWITCHES, ...STATE, autoMerge: true }),
    ).toBe("auto_merge");
  });
});
