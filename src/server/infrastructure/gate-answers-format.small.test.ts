import { describe, expect, test } from "bun:test";

import {
  parseStoredAnswers,
  stringifyAnswers,
} from "@/server/infrastructure/gate-answers-format";

const ANSWERS = [{ question: "Which?", points: ["Which one?"], answer: "MIT" }];

describe("the stored answers", () => {
  test("read back as they were written", () => {
    expect(parseStoredAnswers(stringifyAnswers(ANSWERS))).toEqual(ANSWERS);
  });

  test.each([[undefined], [[]]])("are not stored for %j", (answers) => {
    expect(stringifyAnswers(answers)).toBeNull();
  });

  test("read as none when nothing was stored", () => {
    expect(parseStoredAnswers(null)).toEqual([]);
  });

  test.each(["{", '[{"question":"Which?"}]'])(
    "do not read back from %s",
    (text) => {
      expect(parseStoredAnswers(text)).toBeUndefined();
    },
  );
});
