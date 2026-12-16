import { describe, expect, test } from "bun:test";

import { SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";

describe("the help of the period options", () => {
  test("tells the date format and the time zone of --since", () => {
    expect(SINCE_OPTION.description).toContain("YYYY-MM-DD（日本時間）");
  });

  test("tells what happens when --since is left out", () => {
    expect(SINCE_OPTION.description).toContain("省くと最初から");
  });

  test("tells the time zone of --until", () => {
    expect(UNTIL_OPTION.description).toContain("日本時間");
  });
});
