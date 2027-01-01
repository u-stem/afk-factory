import { describe, expect, test } from "bun:test";

import {
  objectionAnswersPrompt,
  objectionsDocument,
  objectionsPrompt,
  refutationPrompt,
  refutationReportPrompt,
  type RequirementsToRefute,
} from "@/server/application/run-work-item-refutation-prompts";
import type { Design } from "@/server/domain/design";
import {
  type DecidedObjection,
  type Objection,
  OBJECTION_SUBJECTS,
} from "@/server/domain/design-refutation";

// 画面で送った注文。
const person = (note: string) => ({ note, entry: "screen" }) as const;

const ITEM = { title: "Add search", description: "Search the posts." };

const DESIGN: Design = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: [],
};

const REQUIREMENTS: RequirementsToRefute = {
  summary: "Readers can search the posts",
  acceptanceCriteria: ["The list narrows by title"],
  constraints: ["Keep the order"],
  outOfScope: [],
  openQuestions: [],
  approved: true,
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

  test.each([
    [true, "人が、この要件を読んで、承認しました。"],
    [false, "人は、この要件をまだ承認していません。"],
  ])(
    "tells whether a person approved the requirements (%p)",
    (approved, text) => {
      expect(
        promptOf({ requirements: { ...REQUIREMENTS, approved } }),
      ).toContain(text);
    },
  );

  test("does not speak of constraints when there are none", () => {
    expect(
      promptOf({ requirements: { ...REQUIREMENTS, constraints: [] } }),
    ).not.toContain("守る条件は");
  });

  test("fences the notes apart once one of them is of a delegated agent", () => {
    expect(
      promptOf({
        notes: [person("Keep it."), { note: "Shrink it.", entry: "mcp" }],
      }),
    ).toContain(
      "利用者が判断を任せたエージェントの注文(古い順の2件目)\n\n<design-delegated-note-2-n1>\nShrink it.",
    );
  });

  test("puts the notes of people in one fence, apart by an empty line", () => {
    expect(
      promptOf({ notes: [person("Keep it."), person("Shrink it.")] }),
    ).toContain(
      "<design-notes-n1>\nKeep it.\n\nShrink it.\n</design-notes-n1>",
    );
  });

  test("writes no line before the fence of the notes of people", () => {
    expect(promptOf({ notes: [person("Keep it.")] })).not.toContain(
      "注文。古い順",
    );
  });

  test("names how the fences of the notes begin", () => {
    expect(
      promptOf({ notes: [{ note: "Shrink it.", entry: "mcp" }] }),
    ).toContain(
      "名前が design-human-note- か design-delegated-note- で始まる区切りに、",
    );
  });

  test("hands the notes of a redo", () => {
    expect(promptOf({ notes: [person("Keep it small.")] })).toContain(
      "<design-notes-n1>\nKeep it small.",
    );
  });

  test("hands what the approval depends on, and says where it is", () => {
    const prompt = promptOf({
      design: {
        ...DESIGN,
        decision: {
          irreversible: ["The notes are deleted."],
          personSteps: [],
          notDoing: [],
          alternatives: [],
        },
      },
    });

    expect([
      prompt.includes("あるものは、<design-decision-n1> の区切りにあります。"),
      prompt.includes(
        "<design-decision-n1>\n# 取り返しがつかないこと\n\n- The notes are deleted.\n",
      ),
    ]).toEqual([true, true]);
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
      prompt.includes("サブタスクに分ける案は、<design-split-n1>"),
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
  test.each([
    ["no requirements", undefined, [false, false]],
    ["no constraints", { ...REQUIREMENTS, constraints: [] }, [true, false]],
    ["both", REQUIREMENTS, [true, true]],
  ])(
    "offers only the conditions that there are as evidence (%s)",
    (_name, requirements, offered) => {
      const prompt = refutationReportPrompt("structured", requirements);

      expect([
        prompt.includes("`受け入れ条件 1`"),
        prompt.includes("`守る条件 1`"),
      ]).toEqual(offered);
    },
  );

  test("names every subject of an objection", () => {
    const prompt = refutationReportPrompt("structured", undefined);

    expect(
      OBJECTION_SUBJECTS.filter((about) => !prompt.includes(`\`${about}\``)),
    ).toEqual([]);
  });

  test("tells the shape only when the answer is a text", () => {
    expect([
      refutationReportPrompt("text", undefined).includes(
        "`objections` だけを持つ",
      ),
      refutationReportPrompt("structured", undefined).includes(
        "`objections` だけを持つ",
      ),
    ]).toEqual([true, false]);
  });

  test("names the objections that were refused, by their number", () => {
    expect(
      refutationReportPrompt("structured", undefined, [
        { objection: OBJECTION, reason: undefined },
        { objection: OBJECTION, reason: "no_evidence" },
        { objection: OBJECTION, reason: "evidence_not_found" },
      ]),
    ).toStartWith(
      "前の答えには、受け取れない反論がありました。2件目は、見出しか本文か証拠がありませんでした。3件目は、証拠の場所か番号が、ありませんでした。",
    );
  });

  test("says that the shape was wrong when there is nothing to name", () => {
    expect(refutationReportPrompt("structured", undefined, [])).toStartWith(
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

describe("objectionsDocument", () => {
  const answered = (
    title: string,
    answer: DecidedObjection["answer"],
  ): DecidedObjection => ({ ...OBJECTION, title, answer });
  const textOf = (objections: readonly DecidedObjection[]) =>
    objectionsDocument(objections, false)?.parts[0]?.text;

  test("keeps the numbers that the person saw, with every answer", () => {
    const text = textOf([
      answered("First", { status: "fixed", reason: "Match the tags." }),
      answered("Second", { status: "declined", reason: "Out of scope." }),
      answered("Third", null),
    ]);

    expect(text).toMatch(
      /\[1\] must 方針: First\n.*答え: 直した。Match the tags\..*\[2\] must 方針: Second\n.*答え: 直さなかった。Out of scope\..*\[3\] must 方針: Third\n.*答え: なし$/s,
    );
  });

  test("names the fence of the objections", () => {
    expect(
      objectionsDocument([answered("First", null)], false)
        ?.lines("n1")
        .join(""),
    ).toContain("<design-objections-n1>");
  });

  test("hands nothing when there was no objection", () => {
    expect(objectionsDocument([], false)).toBeUndefined();
  });
});
