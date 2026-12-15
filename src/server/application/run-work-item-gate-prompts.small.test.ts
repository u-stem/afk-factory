import { describe, expect, test } from "bun:test";

import { redoNoteParts } from "@/server/application/run-work-item-gate-prompts";

describe("redoNoteParts", () => {
  test("puts the only note in the fence of the current note", () => {
    expect(redoNoteParts(["Keep the API."]).map((part) => part.label)).toEqual([
      "human-note",
    ]);
  });

  test("puts the earlier notes in a fence of their own, oldest first", () => {
    expect(
      redoNoteParts(["First.", "Second.", "Third."]).map((part) => part.text),
    ).toEqual(["First.\n\n---\n\nSecond.", "Third."]);
  });

  test("keeps the fence of the current note, though there is no note", () => {
    expect(redoNoteParts([]).map((part) => part.text)).toEqual([""]);
  });
});
