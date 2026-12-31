/** 人の答えを添えた、決まっていない点を渡すすべての頼みが、答えに従うよう伝えることを確かめる。 */
import { describe, expect, test } from "bun:test";

import {
  basisLines,
  type ReviewBasis,
} from "@/server/application/review-basis-prompt";
import { conditionsPrompt } from "@/server/application/run-work-item-conditions-prompts";
import { designPlan } from "@/server/application/run-work-item-design-prompts";
import { parentPlan } from "@/server/application/run-work-item-parent-prompts";
import { requirementsPlan } from "@/server/application/run-work-item-requirements-prompts";
import type { Design } from "@/server/domain/design";
import type { Requirements } from "@/server/domain/requirements";

const FOLLOW = "その答えに従い";
const POINT = "Which component?";
const ANSWERED = `${POINT} → 人の答え: 「Which one?」には「The page」`;

const requirements = (point: string): Requirements => ({
  summary: "Readers can search",
  acceptanceCriteria: ["The list narrows"],
  constraints: [],
  outOfScope: [],
  openQuestions: [point],
});
const design = (point: string): Design => ({
  summary: "Add a box",
  approach: "Filter the list.",
  files: [],
  openQuestions: [point],
});
const basis = (inRequirements: string, inDesign: string): ReviewBasis => ({
  ...requirements(inRequirements),
  design: { design: design(inDesign), shared: false, sections: [] },
});

// 点を1つ渡して作る、頼みの文。
const PROMPTS: Readonly<Record<string, (point: string) => string>> = {
  "the design of an implementation": (point) =>
    designPlan({ ...design(point), approved: true })
      .lines("n1")
      .join("\n"),
  "the requirements of an implementation": (point) =>
    requirementsPlan({ ...requirements(point), approved: true })
      .lines("n1")
      .join("\n"),
  "the requirements of the parent": (point) =>
    parentPlan(requirements(point), design(POINT), {})
      .flatMap((plan) => plan.lines("n1"))
      .join("\n"),
  "the design of the parent": (point) =>
    parentPlan(requirements(POINT), design(point), {})
      .flatMap((plan) => plan.lines("n1"))
      .join("\n"),
  "the conditions after a summary": (point) =>
    conditionsPrompt(
      { title: "Add search", description: "" },
      requirements(point),
      () => "n1",
    ),
  "the requirements of a review": (point) =>
    basisLines(basis(point, POINT), "n1").join("\n"),
  "the design of a review": (point) =>
    basisLines(basis(POINT, point), "n1").join("\n"),
};

describe.each(Object.entries(PROMPTS))(
  "the open points in %s",
  (_name, promptOf) => {
    test("come with the word to follow the answers of the person", () => {
      expect(promptOf(ANSWERED)).toContain(FOLLOW);
    });

    test("say nothing about answers when nobody answered", () => {
      expect(promptOf(POINT)).not.toContain(FOLLOW);
    });
  },
);
