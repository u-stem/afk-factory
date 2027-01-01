import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import { array, constantFrom } from "fast-check";

import { lacksAdvice, readOpenPoint, withoutAnswer } from "@/shared/open-point";

// 点の文を作る部品。かっこと句点の組み合わせで、分け方が変わる。
const PIECES = ["(", ")", "（", "）", "。", "?", "勧め", "a", " ", "🙂"];
// 分けるときに外すか足す文字を除いた、残りの文字。
const lettersOf = (text: string) => text.replaceAll(/[()（）。\s]/g, "");

describe("readOpenPoint", () => {
  test.each([
    [
      "the question from the advice in half-width brackets",
      "上限は30日と1年のどちらにするか(30日を勧める。ほとんどが収まるため)。",
      {
        question: "上限は30日と1年のどちらにするか",
        advice: "30日を勧める。ほとんどが収まるため。",
        answer: null,
      },
    ],
    [
      "the question from the advice in full-width brackets",
      "上限は30日と1年のどちらにするか（30日を勧める）",
      {
        question: "上限は30日と1年のどちらにするか",
        advice: "30日を勧める。",
        answer: null,
      },
    ],
    [
      "at the last pair of brackets, not at the first",
      "補助のファイル(名前が `.ts` で終わるもの)も含めるか(含めるほうを勧める)。",
      {
        question: "補助のファイル(名前が `.ts` で終わるもの)も含めるか",
        advice: "含めるほうを勧める。",
        answer: null,
      },
    ],
    [
      "brackets inside the advice as a part of the advice",
      "どちらにするか(前(今の形)を勧める(直しやすいため))。",
      {
        question: "どちらにするか",
        advice: "前(今の形)を勧める(直しやすいため)。",
        answer: null,
      },
    ],
    [
      "advice that already ends with a mark",
      "Which one? (Is it the first one?)",
      {
        question: "Which one?",
        advice: "Is it the first one?",
        answer: null,
      },
    ],
    [
      "the answer of a person after the point",
      "どちらにするか(30日を勧める)。 → 人の答え: 「上限は?」には「1年」",
      {
        question: "どちらにするか",
        advice: "30日を勧める。",
        answer: "「上限は?」には「1年」",
      },
    ],
  ])("parts %s", (_what, text, expected) => {
    expect(readOpenPoint(text)).toEqual(expected);
  });

  test.each([
    ["without brackets", "いつ入れるかは、人の判断が要る。"],
    ["that goes on after the brackets", "どちらか(30日を勧める)を選ぶ。"],
    ["that is all in brackets", "(30日を勧める)"],
    ["whose brackets do not pair", "30日)を勧める)"],
    ["with nothing in the brackets", "どちらにするか()"],
    ["that is only a full stop", "。"],
  ])("leaves a point %s as it was written", (_what, text) => {
    expect(readOpenPoint(text)).toEqual({
      question: text,
      advice: null,
      answer: null,
    });
  });

  test("never loses a letter of the point", async () => {
    await expectForAll(
      array(constantFrom(...PIECES), { maxLength: 12 }),
      (pieces) => {
        const point = pieces.join("");
        const { question, advice } = readOpenPoint(point);
        return advice === null
          ? question === point
          : lettersOf(question + advice) === lettersOf(point);
      },
    );
  });
});

describe("lacksAdvice", () => {
  test.each([
    ["says that it has none", "だれの名義か(勧めなし。店が決めるため)。", true],
    ["says so in full-width brackets", "だれの名義か（勧めなし）", true],
    ["has advice", "どちらにするか(30日を勧める)。", false],
    ["has advice that begins alike", "印は(勧めなしという語を勧める)。", false],
    ["says so outside the brackets", "勧めなしにするか(しない)。", false],
    ["cannot be parted", "勧めなし。だれの名義か。", false],
  ])("tells whether a point that %s has no advice", (_what, text, expected) => {
    expect(lacksAdvice(text)).toBe(expected);
  });
});

describe("withoutAnswer", () => {
  test("takes the answer of a person off a point", () => {
    expect(withoutAnswer("Who? → 人の答え: 「Who?」には「us」")).toBe("Who?");
  });
});
