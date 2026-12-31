import { describe, expect, test } from "bun:test";

import { readOverview } from "@/server/domain/design-overview";
import { DESIGN_OVERVIEW_FORMAT } from "@/server/infrastructure/design-overview-format";

import {
  APPROVED_OVERVIEW,
  COMBINED_GATE_OVERVIEW,
  REDONE_OVERVIEW,
} from "./overview-fixtures";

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
