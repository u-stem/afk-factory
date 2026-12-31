import { describe, expect, test } from "bun:test";

import {
  applicableQuestions,
  decidedAnswers,
} from "@/shared/question-conditions";

const BUILD = { text: "Build it?", options: ["Yes", "No"], when: null };
const SIZE = {
  text: "How large?",
  when: { question: "Build it?", option: "Yes" },
};
const UNIT = {
  text: "In lines?",
  when: { question: "How large?", option: "Small" },
};

const applies = (
  questions: Parameters<typeof applicableQuestions>[0],
  ...answers: readonly (string | null)[]
) => applicableQuestions(questions, (index) => answers[index] ?? null);

describe("applicableQuestions", () => {
  test.each<[string, readonly (string | null)[], readonly boolean[]]>([
    ["the option was chosen", ["Yes", "Small"], [true, true, true]],
    ["another option was chosen", ["No", "Small"], [true, false, false]],
    ["the first question has no answer", [null, "Small"], [true, false, false]],
    ["the second question got other words", ["Yes", "?"], [true, true, false]],
  ])("follows the answers when %s", (_name, answers, expected) => {
    expect(applies([BUILD, SIZE, UNIT], ...answers)).toEqual(expected);
  });

  test("asks a question whose condition may be meant by own words", () => {
    expect(applies([BUILD, SIZE], "Yes, but later")).toEqual([true, true]);
  });

  test("asks a question whose condition points at nothing before it", () => {
    expect(applies([SIZE, BUILD], null, "No")).toEqual([true, true]);
  });

  test("asks a question that has no field for a condition", () => {
    expect(applies([{ text: "Who?" }])).toEqual([true]);
  });
});

describe("decidedAnswers", () => {
  const to = (answer: string | null) => ({ answer });

  test("leaves out the questions that the answers made pointless, and keeps one that was left", () => {
    expect(
      decidedAnswers(
        [BUILD, SIZE, { text: "Who?" }],
        [to("No"), to(null), to(null)],
      ),
    ).toEqual([to("No"), to(null)]);
  });

  test("has nothing for a design that was approved without an answer", () => {
    expect(decidedAnswers([BUILD, SIZE], [])).toEqual([]);
  });

  test("keeps the answers when the questions cannot be read back", () => {
    expect(decidedAnswers([], [to("No")])).toEqual([to("No")]);
  });
});
