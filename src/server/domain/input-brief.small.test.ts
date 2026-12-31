import { describe, expect, test } from "bun:test";

import {
  type BriefKind,
  type InputBrief,
  readBrief,
} from "@/server/domain/input-brief";

const QUESTION = {
  text: "Where to fix it?",
  options: ["The factory", "The repository"],
  recommended: 1,
  reason: "The repository stays as it is.",
};
const BRIEF: InputBrief = {
  kind: "decide",
  headline: "The fix is done, but a check cannot write its cache.",
  facts: ["The checks pass with another place for the cache"],
  questions: [QUESTION],
};

describe("readBrief", () => {
  test("keeps a brief whose fields are all filled", () => {
    expect(readBrief(BRIEF)).toEqual(BRIEF);
  });

  test.each<[string, InputBrief | undefined]>([
    ["the answer has another shape", undefined],
    ["the headline is blank", { ...BRIEF, headline: " \n" }],
  ])("is nothing when %s", (_name, draft) => {
    expect(readBrief(draft)).toBeUndefined();
  });

  test("drops blank facts and questions, and puts the others in one line", () => {
    expect(
      readBrief({
        ...BRIEF,
        headline: "Already\nfixed.",
        facts: [" ", "No\nchange"],
        questions: [{ ...QUESTION, text: "" }, QUESTION],
      }),
    ).toEqual({
      ...BRIEF,
      headline: "Already fixed.",
      facts: ["No change"],
    });
  });

  test.each<[BriefKind, number, BriefKind]>([
    ["settled", 1, "decide"],
    ["stuck", 1, "decide"],
    ["decide", 0, "stuck"],
    ["settled", 0, "settled"],
    ["stuck", 0, "stuck"],
  ])("reads %s with %i questions as %s", (kind, count, expected) => {
    const questions = Array.from({ length: count }, () => QUESTION);

    expect(readBrief({ ...BRIEF, kind, questions })?.kind).toBe(expected);
  });
});
