import { describe, expect, test } from "bun:test";

import { isRecordingReason, videoProblem } from "@/server/domain/recording";

const MIB = 1024 * 1024;

describe("videoProblem", () => {
  test.each([
    ["there is no regular file", undefined, "no_video"],
    ["the file is empty", 0, "no_video"],
    ["the file has one byte", 1, undefined],
    ["the file is 50 MiB", 50 * MIB, undefined],
    ["the file is over 50 MiB", 50 * MIB + 1, "too_large"],
  ] as const)("judges the video when %s", (_case, bytes, problem) => {
    expect(videoProblem(bytes)).toBe(problem);
  });
});

describe("isRecordingReason", () => {
  test.each([
    ["no_script", true],
    ["other", false],
    [null, false],
  ])("judges %p", (value, known) => {
    expect(isRecordingReason(value)).toBe(known);
  });
});
