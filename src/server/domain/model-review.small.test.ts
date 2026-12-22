import { describe, expect, test } from "bun:test";

import { modelReviewText } from "@/server/domain/model-review";
import { descriptionTemplate } from "@/shared/description-template";

const { title, description } = modelReviewText("claude-opus-5-6");

describe("modelReviewText", () => {
  test("names the model in the title", () => {
    expect(title).toBe("新しいモデルに合わせて指示を見直す: claude-opus-5-6");
  });

  test.each([
    "`claude-opus-5-6`",
    "やめられるものがないかを見直します",
    "`bun run prompt:sizes`",
    "`docs/development/agent-instructions.md`",
  ])("writes %s in the description", (text) => {
    expect(description).toContain(text);
  });

  test("keeps the headings of the template of a chore", () => {
    const headingsOf = (text: string) =>
      text.split("\n").filter((line) => line.startsWith("## "));

    expect(headingsOf(description)).toEqual(
      headingsOf(descriptionTemplate("chore")),
    );
  });
});
