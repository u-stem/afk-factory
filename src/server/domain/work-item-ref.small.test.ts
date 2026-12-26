import { describe, expect, test } from "bun:test";

import { workItemDigits, workItemRef } from "@/server/domain/work-item-ref";

describe("workItemRef", () => {
  test("writes the key before the number", () => {
    expect(workItemRef(12)).toBe("AFK-12");
  });
});

describe("workItemDigits", () => {
  test.each(["12", "#12", "AFK-12", "afk-12"])("reads %p", (text) => {
    expect(workItemDigits(text)).toBe("12");
  });

  test.each(["", "AFK-", "AFK12", "#AFK-12", "GH-12", "12a"])(
    "does not read %p",
    (text) => {
      expect(workItemDigits(text)).toBeUndefined();
    },
  );
});
