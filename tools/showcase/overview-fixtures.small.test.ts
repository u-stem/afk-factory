import { describe, expect, test } from "bun:test";

import { designText } from "@/server/application/run-work-item-overview-prompts";
import {
  readOverview,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import { DESIGN_FORMAT } from "@/server/infrastructure/design-format";
import { DESIGN_OVERVIEW_FORMAT } from "@/server/infrastructure/design-overview-format";

import {
  combinedDesignOutput,
  designOutput,
  redoneDesignOutput,
} from "./gate-document-fixtures";
import {
  APPROVED_OVERVIEW,
  COMBINED_GATE_OVERVIEW,
  REDONE_OVERVIEW,
} from "./overview-fixtures";

// 保存する要点は、場合を問いと選択肢の文で持つ。エージェントの答えは、番号で持つ。
function numbered(
  { questions }: RecordedOverview,
  when: RecordedOverview["questions"][number]["when"],
) {
  if (when === null) return null;
  const asked = questions.findIndex(({ text }) => text === when.question);
  return {
    question: asked + 1,
    option: (questions[asked]?.options.indexOf(when.option) ?? -1) + 1,
  };
}

// 見本の設計を、サーバーと同じ形に読む。図の中身は、この設計と照らされる。
function sourceOf(output: unknown) {
  const reading = DESIGN_FORMAT.parse(output, {
    criteriaCount: undefined,
    splittable: false,
  });
  return reading.kind === "read"
    ? {
        text: designText(reading.design),
        files: reading.design.files,
        decision: reading.design.decision,
      }
    : { text: "", files: [] };
}

describe("the sample overviews", () => {
  test.each([
    ["the combined gate", COMBINED_GATE_OVERVIEW, combinedDesignOutput()],
    ["the redone design", REDONE_OVERVIEW, redoneDesignOutput()],
    ["the approved design", APPROVED_OVERVIEW, designOutput()],
  ])(
    "%s is an overview that the server reads as it is",
    (_name, overview, output) => {
      const open = overview.questions.flatMap(({ points }) => points);
      const { requirementPoints: _points, ...drawn } = overview;
      const answer = {
        ...drawn,
        questions: overview.questions.map((question) => ({
          ...question,
          points: question.points.map((point) => open.indexOf(point) + 1),
          when: numbered(overview, question.when),
        })),
      };

      expect(
        readOverview(
          DESIGN_OVERVIEW_FORMAT.parse(answer),
          {
            requirements: overview.requirementPoints,
            design: open.slice(overview.requirementPoints.length),
          },
          sourceOf(output),
        ),
      ).toEqual(overview);
    },
  );
});
