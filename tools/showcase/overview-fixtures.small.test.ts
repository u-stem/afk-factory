import { describe, expect, test } from "bun:test";

import {
  readOverview,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import { DESIGN_OVERVIEW_FORMAT } from "@/server/infrastructure/design-overview-format";

import {
  APPROVED_OVERVIEW,
  COMBINED_GATE_OVERVIEW,
  REDONE_OVERVIEW,
} from "./overview-fixtures";

// 保存する図解は、場合を問いと選択肢の文で持つ。エージェントの答えは、番号で持つ。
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

describe("the sample overviews", () => {
  test.each([
    ["the combined gate", COMBINED_GATE_OVERVIEW],
    ["the redone design", REDONE_OVERVIEW],
    ["the approved design", APPROVED_OVERVIEW],
  ])("%s is an overview that the server reads as it is", (_name, overview) => {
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
      readOverview(DESIGN_OVERVIEW_FORMAT.parse(answer), {
        requirements: overview.requirementPoints,
        design: open.slice(overview.requirementPoints.length),
      }),
    ).toEqual(overview);
  });
});
