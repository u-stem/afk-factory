import { describe, expect, test } from "bun:test";

import {
  leftObjectionsDocument,
  objectionAnswersPrompt,
  objectionsPrompt,
  refutationPrompt,
  refutationReportPrompt,
} from "@/server/application/run-work-item-refutation-prompts";
import type { Design } from "@/server/domain/design";
import {
  type DecidedObjection,
  type Objection,
  OBJECTION_SUBJECTS,
} from "@/server/domain/design-refutation";
import type { Requirements } from "@/server/domain/requirements";

const ITEM = { title: "Add search", description: "Search the posts." };

const DESIGN: Design = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: [],
};

const REQUIREMENTS: Requirements = {
  summary: "Readers can search the posts",
  acceptanceCriteria: ["The list narrows by title"],
  constraints: ["Keep the order"],
  outOfScope: [],
  openQuestions: [],
};

const OBJECTION: Objection = {
  label: "must",
  about: "approach",
  title: "The filter drops the tags",
  body: "A tag never matches.",
  evidence: [
    { kind: "code", path: "src/list.ts", line: 12 },
    { kind: "code", path: "src/tag.ts", line: null },
    { kind: "criterion", number: 2 },
    { kind: "constraint", number: 1 },
  ],
};

const nonce = () => "n1";

const promptOf = (
  input: Partial<Parameters<typeof refutationPrompt>[0]> = {},
) =>
  refutationPrompt(
    {
      item: ITEM,
      design: DESIGN,
      requirements: undefined,
      notes: [],
      ...input,
    },
    nonce,
  );

describe("refutationPrompt", () => {
  test("puts the item and the design in fences", () => {
    const prompt = promptOf();

    expect([
      prompt.includes("<work-item-title-n1>\nAdd search"),
      prompt.includes("<design-approach-n1>\nFilter the list."),
    ]).toEqual([true, true]);
  });

  test("tells how to count the conditions of the requirements", () => {
    expect(promptOf({ requirements: REQUIREMENTS })).toContain(
      "守る条件は <requirements-constraints-n1> の区切りで、同じように数えます。",
    );
  });

  test("does not speak of constraints when there are none", () => {
    expect(
      promptOf({ requirements: { ...REQUIREMENTS, constraints: [] } }),
    ).not.toContain("守る条件は");
  });

  test("hands the notes of a redo", () => {
    expect(promptOf({ notes: ["Keep it small."] })).toContain(
      "<design-notes-n1>\nKeep it small.",
    );
  });

  test("hands the split and says where the impact is", () => {
    const prompt = promptOf({
      design: {
        ...DESIGN,
        details: { impact: "None.", sections: [] },
        split: {
          children: [
            {
              title: "Child 1",
              description: "Part 1.",
              criteria: [1],
              order: 1,
              dependsOn: [],
            },
          ],
          noSplitReason: "",
        },
      },
    });

    expect([
      prompt.includes("子の作業項目に分ける案は、<design-split-n1>"),
      prompt.includes("影響の範囲は、<design-impact-n1>"),
    ]).toEqual([true, true]);
  });

  test("does not speak of a split when the design has no child", () => {
    expect(
      promptOf({
        design: { ...DESIGN, split: { children: [], noSplitReason: "Small." } },
      }),
    ).not.toContain("<design-split-");
  });
});

describe("refutationReportPrompt", () => {
  test("names every subject of an objection", () => {
    const prompt = refutationReportPrompt("structured");

    expect(
      OBJECTION_SUBJECTS.filter((about) => !prompt.includes(`\`${about}\``)),
    ).toEqual([]);
  });

  test("tells the shape only when the answer is a text", () => {
    expect([
      refutationReportPrompt("text").includes("`objections` だけを持つ"),
      refutationReportPrompt("structured").includes("`objections` だけを持つ"),
    ]).toEqual([true, false]);
  });

  test("names the objections that were refused, by their number", () => {
    expect(
      refutationReportPrompt("structured", [
        { objection: OBJECTION, reason: undefined },
        { objection: OBJECTION, reason: "no_evidence" },
        { objection: OBJECTION, reason: "evidence_not_found" },
      ]),
    ).toStartWith(
      "前の答えには、受け取れない反論がありました。2件目は、見出しか本文か証拠がありませんでした。3件目は、証拠の場所か番号が、ありませんでした。",
    );
  });

  test("says that the shape was wrong when there is nothing to name", () => {
    expect(refutationReportPrompt("structured", [])).toStartWith(
      "前の答えは、決まった形ではありませんでした。",
    );
  });
});

describe("objectionsPrompt", () => {
  test("numbers the objections and writes their evidence in the fence", () => {
    expect(objectionsPrompt([OBJECTION], nonce)).toContain(
      [
        "<design-objections-n1>",
        "[1] must 方針: The filter drops the tags",
        "A tag never matches.",
        "証拠: src/list.ts:12、src/tag.ts、受け入れ条件 2、守る条件 1",
      ].join("\n"),
    );
  });

  test("calls a section by its title", () => {
    expect(
      objectionsPrompt([{ ...OBJECTION, about: "flow" }], nonce),
    ).toContain("[1] must 処理の流れ: ");
  });
});

describe("objectionAnswersPrompt", () => {
  test("asks for one answer for each number", () => {
    expect(objectionAnswersPrompt(3, "structured")).toContain(
      "1 から 3 までの番号ごとに",
    );
  });

  test("tells the shape only when the answer is a text", () => {
    expect([
      objectionAnswersPrompt(1, "text").includes(
        "`answers` と `design` を持つ",
      ),
      objectionAnswersPrompt(1, "structured").includes(
        "`answers` と `design` を持つ",
      ),
    ]).toEqual([true, false]);
  });

  test("starts with the reason why the design was refused", () => {
    expect(
      objectionAnswersPrompt(1, "structured", {
        kind: "design",
        text: "設計が長すぎました。",
      }),
    ).toStartWith("設計が長すぎました。\n");
  });
});

describe("leftObjectionsDocument", () => {
  const LEFT: DecidedObjection = {
    ...OBJECTION,
    answer: { status: "declined", reason: "Tags are out of scope." },
  };

  test("hands the objections with the reasons why they were left", () => {
    expect(leftObjectionsDocument([LEFT])?.parts[0]?.text).toContain(
      "直さなかった理由: Tags are out of scope.",
    );
  });

  test("writes no reason for an objection without an answer", () => {
    expect(
      leftObjectionsDocument([{ ...LEFT, answer: null }])?.parts[0]?.text,
    ).not.toContain("直さなかった理由");
  });

  test("names the fence of the objections", () => {
    expect(leftObjectionsDocument([LEFT])?.lines("n1").join("")).toContain(
      "<design-objections-n1>",
    );
  });

  test("hands nothing when no objection is left", () => {
    expect(leftObjectionsDocument([])).toBeUndefined();
  });
});
