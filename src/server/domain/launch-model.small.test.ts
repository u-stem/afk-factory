import { describe, expect, test } from "bun:test";

import {
  continuedModelOf,
  type LaunchModel,
} from "@/server/domain/launch-model";

describe("continuedModelOf", () => {
  test.each<[string, LaunchModel | null, string | null, LaunchModel | null]>([
    ["a claude session with the alias chosen now", "haiku", "opus", "haiku"],
    ["a claude session with no model chosen now", null, "opus", null],
    ["a claude session after codex was chosen", "gpt-6-luna", "opus", "opus"],
    ["a claude session that named no model", "gpt-6-luna", null, null],
    ["a claude session of a removed alias", "gpt-6-luna", "old", null],
    [
      "a codex session after claude was chosen",
      "opus",
      "gpt-6-luna",
      "gpt-6-luna",
    ],
    [
      "a codex session after another codex model was chosen",
      "gpt-6.2-sol",
      "gpt-6-luna",
      "gpt-6-luna",
    ],
  ])("continues %s", (_, chosen, begun, model) => {
    expect(continuedModelOf(chosen, begun)).toBe(model);
  });
});
