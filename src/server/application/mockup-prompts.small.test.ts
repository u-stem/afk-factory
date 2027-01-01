import { describe, expect, test } from "bun:test";

import {
  mockupPlan,
  mockupReviewLines,
  previousMockupLines,
} from "@/server/application/mockup-prompts";

const FILE = "/data/runs/run-1/mockup.html";

// 渡し先ごとの、頼みに足す文。
const linesOf = {
  implementation: (file: string | undefined, shared = false) =>
    mockupPlan(file, shared).flatMap(({ lines }) => lines("n1")),
  redo: (file: string | undefined) => previousMockupLines(file, false),
  review: (file: string | undefined, shared = false) =>
    mockupReviewLines(file, shared),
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

    test("tell to read the states that are hidden at first too", () => {
      expect(linesOf[reader](FILE).join("\n")).toContain(
        "はじめは隠れている状態も読み、",
      );
    });

    test("are not there without a mockup", () => {
      expect(linesOf[reader](undefined)).toEqual([]);
    });
  },
);

test.each(["implementation", "review"] as const)(
  "the lines for the %s put the description and the design before the mockup",
  (reader) => {
    expect(linesOf[reader](FILE).join("\n")).toContain(
      "タスクの説明か設計の文と食い違うときは",
    );
  },
);

// 人は、仮に決めたことも、見本と一緒に承認する。
test.each(["implementation", "review"] as const)(
  "the lines for the %s take what the mockup assumes as a part of it",
  (reader) => {
    expect(linesOf[reader](FILE).join("\n")).toContain(
      "仮に決めて描いたことがあれば、それも見本の一部とします。",
    );
  },
);

test.each(["implementation", "review"] as const)(
  "the lines for the %s keep the switch and the boxes that only the mockup has out of the real screen",
  (reader) => {
    expect(linesOf[reader](FILE).join("\n")).toContain(
      "見本の状態の切り替え、見本の画面を収める箱（幅、横の動き、その属性）は、",
    );
  },
);

test.each(["implementation", "review"] as const)(
  "the lines for the %s name the states to match, so that the old screen is not one of them",
  (reader) => {
    const text = linesOf[reader](FILE).join("\n");

    expect([
      text.includes("「後」と、空や失敗などの状態の、配置、文、部品の状態"),
      text.includes("ほかの状態"),
    ]).toEqual([true, false]);
  },
);

describe.each(["implementation", "review"] as const)(
  "the lines on the mockup of a parent for the %s",
  (reader) => {
    test("limit a child to its own part, and say so only to a child", () => {
      expect(
        [true, false].map((shared) =>
          linesOf[reader](FILE, shared).join("\n").includes("親の全体のもの"),
        ),
      ).toEqual([true, false]);
    });
  },
);
