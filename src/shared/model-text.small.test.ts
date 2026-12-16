import { describe, expect, test } from "bun:test";

import { modelsText } from "@/shared/model-text";

describe("modelsText", () => {
  test("writes one model after the heading", () => {
    expect(modelsText(["claude-sonnet-5-5"])).toBe("モデル claude-sonnet-5-5");
  });

  test("joins several models with 、 in the order given", () => {
    expect(modelsText(["claude-sonnet-5-5", "claude-haiku-5-5"])).toBe(
      "モデル claude-sonnet-5-5、claude-haiku-5-5",
    );
  });
});
