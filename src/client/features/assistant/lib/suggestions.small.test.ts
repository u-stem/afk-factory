import { describe, expect, test } from "bun:test";

import { suggestedQuestions } from "@/client/features/assistant/lib/suggestions";

describe("suggestedQuestions", () => {
  test.each(["/items/abc", "/items/abc/runs"])(
    "asks about the item on its screen (%s)",
    (path) => {
      expect(suggestedQuestions(path)).toContain(
        "このタスクは、今どうなっていますか？",
      );
    },
  );

  test.each(["/", "/attention", "/settings", "/items"])(
    "asks about the factory elsewhere (%s)",
    (path) => {
      expect(suggestedQuestions(path)).toContain(
        "今、私がすることはありますか？",
      );
    },
  );
});
