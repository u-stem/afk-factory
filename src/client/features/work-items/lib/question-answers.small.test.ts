import { describe, expect, test } from "bun:test";

import {
  parseAnswersDraft,
  serializeAnswersDraft,
} from "@/client/features/work-items/lib/question-answers";
import {
  type AnswerChoice,
  type Question,
  startingChoice,
} from "@/shared/question-answers";

const LICENCE: Question = {
  text: "Which licence?",
  options: ["MIT", "Apache-2.0"],
  recommended: 1,
  reason: "It asks little.",
};
const WHO: Question = {
  ...LICENCE,
  text: "Who?",
  recommended: null,
};
const QUESTIONS = [LICENCE, WHO];
const START = QUESTIONS.map(startingChoice);

const own = (text: string): AnswerChoice => ({ choice: "own", own: text });

describe("the draft of the answers", () => {
  const parse = parseAnswersDraft("run-1", QUESTIONS);
  const changed = [own("Both"), START[1] ?? own("")];

  test("reads back as it was written", () => {
    expect(parse(serializeAnswersDraft("run-1", QUESTIONS, changed))).toEqual(
      changed,
    );
  });

  test.each<[string, readonly AnswerChoice[]]>([
    ["nothing was changed", START],
    ["there is no choice yet", []],
  ])("is not kept while %s", (_name, choices) => {
    expect(serializeAnswersDraft("run-1", QUESTIONS, choices)).toBeNull();
  });

  test("keeps the words even after the recommended option is taken again", () => {
    expect(
      serializeAnswersDraft("run-1", QUESTIONS, [{ choice: 0, own: "Both" }]),
    ).not.toBeNull();
  });

  test("goes back to the questions that are left, and starts a new one over", () => {
    const saved = serializeAnswersDraft("run-1", QUESTIONS, [
      { choice: 1, own: "" },
      own("Us"),
    ]);
    const added = { ...LICENCE, text: "Which colour?" };

    expect(parseAnswersDraft("run-1", [WHO, added])(saved)).toEqual([
      own("Us"),
      startingChoice(added),
    ]);
  });

  test.each<[string, string | null]>([
    ["of another run", serializeAnswersDraft("run-2", QUESTIONS, changed)],
    ["that is broken", "{"],
    ["that does not exist", null],
  ])("is not read when it is one %s", (_name, saved) => {
    expect(parse(saved)).toBeUndefined();
  });
});
