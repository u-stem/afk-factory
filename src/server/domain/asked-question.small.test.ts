import { describe, expect, test } from "bun:test";

import { readQuestion } from "@/server/domain/asked-question";

const QUESTION = {
  text: "Which licence?",
  options: ["MIT", "Apache-2.0"],
  recommended: 1,
  reason: "It asks little.",
};

describe("readQuestion", () => {
  test("keeps a question whose fields are all filled", () => {
    expect(readQuestion(QUESTION)).toEqual(QUESTION);
  });

  test("puts every field in one line without hidden characters", () => {
    expect(
      readQuestion({
        text: "Which\nlicence?\u202e",
        options: ["M\u202eIT", " Apache-2.0 "],
        recommended: 1,
        reason: "It asks\n\nlittle.",
      }),
    ).toEqual(QUESTION);
  });

  test("takes the marks of code out of every field", () => {
    expect(
      readQuestion({
        text: "Which `licence`?",
        options: ["`MIT`", "Apache-2.0"],
        recommended: 1,
        reason: "It `asks` little.",
      }),
    ).toEqual(QUESTION);
  });

  test("leaves out a question without a text", () => {
    expect(readQuestion({ ...QUESTION, text: " \n" })).toBeUndefined();
  });

  test.each([0, 3])(
    "recommends nothing when the option %i does not exist",
    (recommended) => {
      expect(
        readQuestion({ ...QUESTION, recommended })?.recommended,
      ).toBeNull();
    },
  );

  test("is answered in words when an option is blank, because the numbers would shift", () => {
    expect(
      readQuestion({ ...QUESTION, options: [" ", "MIT"], recommended: 2 }),
    ).toMatchObject({ options: [], recommended: null });
  });
});
