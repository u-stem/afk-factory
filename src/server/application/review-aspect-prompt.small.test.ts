import { describe, expect, test } from "bun:test";

import {
  aspectFieldLine,
  aspectLines,
} from "@/server/application/review-aspect-prompt";

describe("aspectLines", () => {
  test("has one line for each aspect that applies, in the given order", () => {
    expect(
      aspectLines(["acceptance", "impact", "migration"])
        .split("\n")
        .flatMap((line) => /^ {2}- `(\w+)`: /.exec(line)?.[1] ?? []),
    ).toEqual(["acceptance", "impact", "migration"]);
  });

  test("asks to check the rules of the screens for the aspect of the user", () => {
    expect(aspectLines(["ui"])).toContain("画面の決まりの文書");
  });

  test("does not ask about the rules of the screens without that aspect", () => {
    expect(aspectLines(["acceptance", "impact"])).not.toContain("画面の決まり");
  });
});

describe("aspectFieldLine", () => {
  test("offers only the aspects that the review read for", () => {
    expect(aspectFieldLine(["acceptance", "security"])).toContain(
      "`acceptance`、`security` のどれか",
    );
  });
});
