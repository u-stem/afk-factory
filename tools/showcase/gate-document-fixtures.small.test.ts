import { describe, expect, test } from "bun:test";

import { DESIGN_FORMAT } from "@/server/infrastructure/design-format";
import { REQUIREMENTS_FORMAT } from "@/server/infrastructure/requirements-format";

import {
  DESIGN_GATE_TITLE,
  designOutput,
  redoneDesignOutput,
  REQUIREMENTS_GATE_TITLE,
  requirementsOutput,
} from "./gate-document-fixtures";

// 分ける案を確かめない文脈。要件を書かないパターンの設計と同じである。
const UNSPLITTABLE = { criteriaCount: undefined, splittable: false };

describe("designOutput", () => {
  test("is a design that the server reads, with files and a point that is not decided", () => {
    const reading = DESIGN_FORMAT.parse(designOutput(), UNSPLITTABLE);
    const design = reading.kind === "read" ? reading.design : undefined;

    expect([design?.files.length, design?.openQuestions.length]).toEqual([
      4, 1,
    ]);
  });
});

describe("redoneDesignOutput", () => {
  test("is a design that the server reads, without a point that is not decided", () => {
    const reading = DESIGN_FORMAT.parse(redoneDesignOutput(), UNSPLITTABLE);
    const design = reading.kind === "read" ? reading.design : undefined;

    expect([design?.files.length, design?.openQuestions.length]).toEqual([
      2, 0,
    ]);
  });
});

describe("requirementsOutput for the title of an item", () => {
  test("is about the delivery date for the item at the requirements gate", () => {
    expect(requirementsOutput(REQUIREMENTS_GATE_TITLE).summary).toContain(
      "配達の予定日",
    );
  });

  test("is about the count of orders for the item that writes both documents", () => {
    expect(requirementsOutput(DESIGN_GATE_TITLE).summary).toContain(
      "注文の件数",
    );
  });

  test("is read by the server for the count of orders as well", () => {
    expect(
      REQUIREMENTS_FORMAT.parse(requirementsOutput(DESIGN_GATE_TITLE)).kind,
    ).toBe("read");
  });

  test("is about the sort by price for another title", () => {
    expect(
      requirementsOutput("商品の一覧を、価格の順に並べ替えられるようにする")
        .summary,
    ).toContain("価格の安い順");
  });

  test("is read by the server for the delivery date as well", () => {
    expect(
      REQUIREMENTS_FORMAT.parse(requirementsOutput(REQUIREMENTS_GATE_TITLE))
        .kind,
    ).toBe("read");
  });
});

describe("requirementsOutput", () => {
  test("is requirements that the server reads, with a point that is not decided", () => {
    const reading = REQUIREMENTS_FORMAT.parse(requirementsOutput());

    expect(
      reading.kind === "read"
        ? [
            reading.requirements.acceptanceCriteria.length,
            reading.requirements.outOfScope.length,
            reading.requirements.openQuestions.length,
          ]
        : reading.kind,
    ).toEqual([4, 2, 1]);
  });
});
