import { describe, expect, test } from "bun:test";

import {
  type AnswerChoice,
  answersToSend,
  answerTextOf,
  type GateQuestion,
  parseAnswersDraft,
  serializeAnswersDraft,
  startingChoice,
  unansweredOf,
} from "@/client/features/work-items/lib/gate-answers";

const LICENCE: GateQuestion = {
  text: "Which licence?",
  options: ["MIT", "Apache-2.0"],
  recommended: 1,
  reason: "It asks little.",
  points: ["Which licence is it?"],
};
const WHO: GateQuestion = {
  ...LICENCE,
  text: "Who?",
  recommended: null,
  points: ["Who?"],
};
const FREE: GateQuestion = { ...WHO, options: [] };
const QUESTIONS = [LICENCE, WHO];
const START = QUESTIONS.map(startingChoice);

const own = (text: string): AnswerChoice => ({ choice: "own", own: text });

describe("startingChoice", () => {
  test.each<[string, GateQuestion, AnswerChoice["choice"]]>([
    ["takes the recommended option", LICENCE, 0],
    ["takes nothing when nothing is recommended", WHO, null],
    ["asks for words when there is no option", FREE, "own"],
  ])("%s", (_name, question, choice) => {
    expect(startingChoice(question)).toEqual({ choice, own: "" });
  });
});

describe("answerTextOf", () => {
  test.each<[string, AnswerChoice, string]>([
    ["the text of an option", { choice: 1, own: "x" }, "Apache-2.0"],
    ["the words of the person", own(" Both "), "Both"],
    ["nothing before a choice", { choice: null, own: "x" }, ""],
    ["nothing for an option that does not exist", { choice: 9, own: "" }, ""],
  ])("is %s", (_name, choice, text) => {
    expect(answerTextOf(LICENCE, choice)).toBe(text);
  });
});

describe("answersToSend", () => {
  test("leaves out the questions without an answer, and keeps the places of the others", () => {
    expect(answersToSend([WHO, LICENCE], [START[1] ?? own("")])).toEqual([
      { question: 1, answer: "MIT" },
    ]);
  });
});

describe("unansweredOf", () => {
  test("counts the questions without an answer, by whether an option is recommended", () => {
    expect(
      unansweredOf([LICENCE, LICENCE, WHO, FREE], [own(" "), own("Both")]),
    ).toEqual({ recommended: 1, open: 2 });
  });
});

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
