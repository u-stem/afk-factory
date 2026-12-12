import { describe, expect, test } from "bun:test";

import {
  judgePostMergeCi,
  POST_MERGE_CI_NONE_AFTER_MS,
} from "@/server/domain/post-merge";

const MERGED_AT = new Date("2026-12-01T00:00:00.000Z");

function after(ms: number): Date {
  return new Date(MERGED_AT.getTime() + ms);
}

describe("judgePostMergeCi", () => {
  test("passes a successful check", () => {
    expect(judgePostMergeCi("success", MERGED_AT, after(1000))).toBe("passed");
  });

  test("fails a failed check", () => {
    expect(judgePostMergeCi("failure", MERGED_AT, after(1000))).toBe("failed");
  });

  test("waits for a check that has not finished", () => {
    expect(judgePostMergeCi("pending", MERGED_AT, after(1000))).toBeNull();
  });

  test("waits when there is no check yet and the merge is recent", () => {
    expect(judgePostMergeCi("none", MERGED_AT, after(1000))).toBeNull();
  });

  test("waits when there is no check and the merge is exactly the limit old", () => {
    expect(
      judgePostMergeCi("none", MERGED_AT, after(POST_MERGE_CI_NONE_AFTER_MS)),
    ).toBeNull();
  });

  test("decides there is no CI when there is no check after the limit", () => {
    expect(
      judgePostMergeCi(
        "none",
        MERGED_AT,
        after(POST_MERGE_CI_NONE_AFTER_MS + 1),
      ),
    ).toBe("none");
  });

  test("does not wait for a finished check however old the merge is", () => {
    expect(
      judgePostMergeCi(
        "failure",
        MERGED_AT,
        after(POST_MERGE_CI_NONE_AFTER_MS * 3),
      ),
    ).toBe("failed");
  });
});
