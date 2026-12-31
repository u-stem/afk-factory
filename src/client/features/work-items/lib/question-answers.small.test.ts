import { describe, expect, test } from "bun:test";

import {
  type AnswerChoice,
  answersOutsideDesign,
  answersToSend,
  answerTextOf,
  choiceBeyondDesign,
  LEADING_QUESTIONS_MAX,
  noteAfterAnswers,
  parseAnswersDraft,
  type Question,
  questionsInPlay,
  restingQuestions,
  serializeAnswersDraft,
  startingChoice,
  unansweredOf,
} from "@/client/features/work-items/lib/question-answers";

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
const FREE: Question = { ...WHO, options: [] };
const QUESTIONS = [LICENCE, WHO];
const START = QUESTIONS.map(startingChoice);

const own = (text: string): AnswerChoice => ({ choice: "own", own: text });

describe("startingChoice", () => {
  test.each<[string, Question, AnswerChoice["choice"]]>([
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

describe("a question that depends on another answer", () => {
  const BUILD: Question = {
    text: "Build it?",
    options: ["No", "Yes"],
    recommended: 1,
    reason: "",
    when: null,
    redoOptions: [2],
  };
  const SIZE: Question = {
    ...WHO,
    text: "How large?",
    when: { question: "Build it?", option: "Yes" },
    redoOptions: [1],
  };
  const ASKED = [BUILD, SIZE];
  const no: AnswerChoice = { choice: 0, own: "" };
  const yes: AnswerChoice = { choice: 1, own: "" };

  test.each<[string, AnswerChoice, readonly boolean[]]>([
    ["is not in play while the other option is chosen", no, [true, false]],
    ["comes into play with its option", yes, [true, true]],
  ])("%s", (_name, choice, expected) => {
    expect(questionsInPlay(ASKED, [choice, no])).toEqual(expected);
  });

  test("is not sent while it is not in play, even with a choice", () => {
    expect(answersToSend(ASKED, [no, yes])).toEqual([
      { question: 0, answer: "No" },
    ]);
  });

  test("is not counted as unanswered while it is not in play", () => {
    expect(unansweredOf(ASKED, [])).toEqual({ recommended: 0, open: 0 });
  });

  test.each<[string, readonly AnswerChoice[], string | undefined]>([
    ["the recommended option", [no, no], undefined],
    ["the option that the design cannot do", [yes, yes], "Yes"],
    ["own words", [own("Later")], undefined],
    ["a question that own words brought in", [own("Later"), no], "MIT"],
    ["nothing yet", [], undefined],
  ])("needs a new design for %s: %j", (_name, choices, expected) => {
    expect(choiceBeyondDesign(ASKED, choices)).toBe(expected);
  });

  test("comes into play with own words, because they may mean its option", () => {
    expect(questionsInPlay(ASKED, [own("Yes, but later"), no])).toEqual([
      true,
      true,
    ]);
  });

  test("tells a new design what it does not hold yet, even when that is the recommendation", () => {
    const year: Question = {
      ...SIZE,
      text: "Which year?",
      recommended: 1,
    };

    expect(answersOutsideDesign([BUILD, year, LICENCE], [yes, no])).toEqual([
      { question: "Build it?", answer: "Yes" },
      { question: "Which year?", answer: "MIT" },
    ]);
  });

  test("tells a new design nothing while the answers are the recommended ones", () => {
    expect(answersOutsideDesign([BUILD, SIZE, LICENCE], [no])).toEqual([]);
  });

  test("needs no new design when the question has no field for it", () => {
    expect(choiceBeyondDesign([LICENCE], [yes])).toBeUndefined();
  });
});

describe("restingQuestions", () => {
  const settled: Question = { ...LICENCE, options: ["MIT"] };
  const free: Question = { ...LICENCE, recommended: null };
  const leading = Array.from({ length: LEADING_QUESTIONS_MAX }, () => LICENCE);
  const dependent: Question = {
    ...LICENCE,
    when: { question: LICENCE.text, option: "Apache-2.0" },
  };

  test.each<[string, readonly Question[], boolean]>([
    ["the last of the leading questions", leading, false],
    ["a question after the leading ones", [...leading, LICENCE], true],
    [
      "a question without a recommendation after the leading ones",
      [...leading, free],
      false,
    ],
    ["a question that the design settled", [settled], true],
    [
      "a question after others that the design settled",
      [settled, settled, settled, LICENCE],
      false,
    ],
    [
      "a question after others that are not asked yet",
      [LICENCE, dependent, dependent, LICENCE],
      false,
    ],
  ])("puts %s behind: %#", (_name, questions, expected) => {
    expect(restingQuestions(questions).at(-1)).toBe(expected);
  });
});

describe("noteAfterAnswers", () => {
  const said = { question: "Build it?", answer: "Yes" };

  test.each<[string, Parameters<typeof noteAfterAnswers>, string]>([
    [
      "both",
      [[said, said], " Soon. "],
      "「Build it?」には「Yes」\n「Build it?」には「Yes」\n\nSoon.",
    ],
    ["the answers alone", [[said], " "], "「Build it?」には「Yes」"],
    ["the note alone", [[], "Soon."], "Soon."],
    ["nothing", [[], ""], ""],
  ])("writes %s", (_name, given, expected) => {
    expect(noteAfterAnswers(...given)).toBe(expected);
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
