import { describe, expect, test } from "bun:test";

import {
  mockupPrompt,
  mockupReportPrompt,
} from "@/server/application/run-work-item-mockup-prompts";

const nonce = () => "n1";

describe("mockupPrompt", () => {
  test("points to the file that tells how to write a mockup", () => {
    expect(
      mockupPrompt("A box.", nonce, "/ext/methods/afk-design-screen.md"),
    ).toContain("`/ext/methods/afk-design-screen.md`");
  });

  test("points to no file when there is none", () => {
    expect(mockupPrompt("A box.", nonce, undefined)).not.toContain(
      "見本の書き方は、",
    );
  });
});

describe("mockupPrompt with the recorded design", () => {
  test("fences the section of the screens that was recorded", () => {
    expect(mockupPrompt("A box.", nonce, undefined)).toContain(
      "<design-screen-n1>\nA box.\n</design-screen-n1>",
    );
  });
});

describe("mockupReportPrompt", () => {
  test("asks for a JSON block only when the answer is text", () => {
    expect(
      (["text", "structured"] as const).map((form) =>
        mockupReportPrompt(form).includes("囲みの中は、"),
      ),
    ).toEqual([true, false]);
  });

  // 書き方のファイル(`afk-design-screen.md`)は、前と後を切り替えて見せるよう頼む。
  test("asks for both sides of the change, with the new one in sight first", () => {
    const text = mockupReportPrompt("structured");

    expect([
      text.includes("変更の前と後の両方で描いてください。"),
      text.includes("開いた直後に、変更の後の主な状態が見えるように"),
      text.includes("並べて描いて"),
    ]).toEqual([true, true, false]);
  });

  test("tells first why the last answer was refused", () => {
    expect(mockupReportPrompt("text", "nothing")).toStartWith(
      "前の答えには、見本も、作らない理由もありませんでした。",
    );
  });
});
