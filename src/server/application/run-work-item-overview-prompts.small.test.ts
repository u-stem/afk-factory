import { describe, expect, test } from "bun:test";

import {
  type OverviewMaterial,
  overviewPrompt,
} from "@/server/application/run-work-item-overview-prompts";
import type { Design } from "@/server/domain/design";

const MATERIAL: OverviewMaterial = {
  title: "Retry after a failure",
  description: "It stops at night.",
  design: {
    summary: "Try again.",
    approach: "Count the tries.",
    files: ["src/retry.ts"],
    openQuestions: ["How many times?"],
  },
  requirements: undefined,
  open: [],
  drawn: false,
};

const promptOf = (material: Partial<OverviewMaterial> = {}) =>
  overviewPrompt({ ...MATERIAL, ...material }, () => "n1");

describe("overviewPrompt", () => {
  test("passes the title, the description and the design as fenced data", () => {
    expect(promptOf()).toContain(
      "<work-item-n1>\nRetry after a failure\n</work-item-n1>\n\n<description-n1>\nIt stops at night.\n</description-n1>\n\n<design-to-draw-n1>\nTry again.\n\nCount the tries.\n</design-to-draw-n1>",
    );
  });

  test("leaves out the files, the open questions and the split, which are shown beside the overview", () => {
    const prompt = promptOf({
      design: {
        ...MATERIAL.design,
        split: {
          children: [
            {
              title: "Count first",
              description: "D",
              criteria: [1],
              order: 1,
              dependsOn: [],
            },
          ],
          noSplitReason: "",
        },
      },
    });

    expect(prompt).not.toMatch(/retry\.ts|How many times|Count first/);
  });

  test("passes the impact and the sections of the design", () => {
    const prompt = promptOf({
      design: {
        ...MATERIAL.design,
        details: {
          impact: "Only the list.",
          sections: [{ kind: "screen", text: "A new button." }],
        },
      },
    });

    expect(prompt).toContain(
      "# 影響の範囲\n\nOnly the list.\n\n# 画面と出力\n\nA new button.\n",
    );
  });

  describe("what the approval depends on", () => {
    const NOTHING = {
      irreversible: [],
      personSteps: [],
      notDoing: [],
      alternatives: [],
    };
    const KEEP = "1つも落とさず、まとめもせずに";
    const promptWith = (decision: Design["decision"]) =>
      promptOf({
        design: {
          ...MATERIAL.design,
          ...(decision === undefined ? {} : { decision }),
        },
      });

    test("is passed at the end of the design", () => {
      expect(promptWith({ ...NOTHING, notDoing: ["The review"] })).toContain(
        "# やらないこと\n\n- The review\n</design-to-draw-n1>",
      );
    });

    test.each<[string, Design["decision"], boolean]>([
      [
        "what cannot be undone",
        { ...NOTHING, irreversible: ["The notes go"] },
        true,
      ],
      [
        "what a person must do",
        { ...NOTHING, personSteps: [{ at: "after_merge", text: "Turn on" }] },
        true,
      ],
      ["only what is left out", { ...NOTHING, notDoing: ["R"] }, false],
      ["no field for it", undefined, false],
    ])("has to be kept from a design with %s", (_name, decision, asks) => {
      expect(promptWith(decision).includes(KEEP)).toBe(asks);
    });
  });

  test("passes the requirements that are reviewed with the design, without their empty lists", () => {
    const prompt = promptOf({
      requirements: {
        summary: "Do not stop at once.",
        acceptanceCriteria: ["It retries twice."],
        constraints: [],
        outOfScope: ["The login"],
        openQuestions: ["Which failures?"],
      },
    });

    expect(prompt).toContain(
      "<requirements-n1>\nDo not stop at once.\n\n# 受け入れ条件\n\n- It retries twice.\n\n# 今回はしないこと\n\n- The login\n</requirements-n1>",
    );
  });

  test("names the fence of the requirements only when there are any", () => {
    expect(promptOf()).not.toContain("<requirements-n1>");
  });

  test.each([
    ["for a figure without a mockup", false, true],
    ["for no figure beside a mockup", true, false],
  ])("asks %s", (_name, drawn, asks) => {
    const prompt = promptOf({ drawn });

    expect([
      prompt.includes("`figure`"),
      prompt.includes("別に作った見本"),
    ]).toEqual([asks, !asks]);
  });

  test("numbers the open points in a fence of their own, and asks for questions", () => {
    const prompt = promptOf({ open: ["Which failures?", "How many times?"] });

    expect([
      prompt.includes(
        "<open-points-n1>\n1. Which failures?\n2. How many times?\n</open-points-n1>",
      ),
      prompt.includes("点は <open-points-n1> の区切りの中にあり"),
    ]).toEqual([true, true]);
  });

  test("asks for no question when no point is open", () => {
    expect(promptOf()).toContain("- `questions`: 空にしてください。");
  });
});
