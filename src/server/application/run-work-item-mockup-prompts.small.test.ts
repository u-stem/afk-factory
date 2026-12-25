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

  test("tells first why the last answer was refused", () => {
    expect(mockupReportPrompt("text", "nothing")).toStartWith(
      "前の答えには、見本も、作らない理由もありませんでした。",
    );
  });
});
