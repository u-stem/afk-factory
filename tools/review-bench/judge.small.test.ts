import { describe, expect, test } from "bun:test";

import { judgePrompt, readJudgement } from "./judge";

describe("readJudgement", () => {
  test("reads a hit with its evidence", () => {
    const answer = { hit: true, evidence: [2], reason: "same" };

    expect(readJudgement(answer, 2)).toEqual(answer);
  });

  test("reads a miss without evidence", () => {
    const answer = { hit: false, evidence: [], reason: "other" };

    expect(readJudgement(answer, 2)).toEqual(answer);
  });

  test.each([
    ["a finding that does not exist", { hit: true, evidence: [3], reason: "" }],
    ["the number zero", { hit: true, evidence: [0], reason: "" }],
    ["a hit without evidence", { hit: true, evidence: [], reason: "" }],
    ["another form", { hit: "yes" }],
    ["no answer", undefined],
  ])("does not decide on %s", (_name, answer) => {
    expect(readJudgement(answer, 2).hit).toBeNull();
  });
});

describe("judgePrompt", () => {
  const prompt = judgePrompt(
    { id: "1-a", file: "a.ts", what: "WHAT", foundWhen: "WHEN" },
    [
      {
        path: "a.ts",
        line: 3,
        label: "must",
        depth: null,
        title: "TITLE",
        body: "BODY",
        checked: [],
      },
    ],
    () => "nonce",
  );

  test("fences the defect and the numbered findings as data", () => {
    expect(prompt).toContain(
      '<defect-nonce>\n{"file":"a.ts","what":"WHAT","foundWhen":"WHEN"}\n</defect-nonce>',
    );
    expect(prompt).toContain('<findings-nonce>\n{"number":1,"path":"a.ts"');
  });
});
