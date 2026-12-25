import { describe, expect, test } from "bun:test";

import {
  mockupPlan,
  mockupReviewLines,
  previousMockupLines,
} from "@/server/application/mockup-prompts";

const FILE = "/data/runs/run-1/mockup.html";

// 渡し先ごとの、頼みに足す文。
const linesOf = {
  implementation: (file: string | undefined) =>
    mockupPlan(file).flatMap(({ lines }) => lines("n1")),
  redo: previousMockupLines,
  review: mockupReviewLines,
};

describe.each(["implementation", "redo", "review"] as const)(
  "the lines on the mockup for the %s",
  (reader) => {
    test("name the file, and tell to read it without opening it in a browser", () => {
      const text = linesOf[reader](FILE).join("\n");

      expect([
        text.includes(FILE),
        text.includes("開かず、Read で読むだけにしてください。"),
      ]).toEqual([true, true]);
    });

    test("are not there without a mockup", () => {
      expect(linesOf[reader](undefined)).toEqual([]);
    });
  },
);
