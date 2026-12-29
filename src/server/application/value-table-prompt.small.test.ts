import { describe, expect, test } from "bun:test";

import {
  VALUE_TABLE_MAX_LENGTH,
  valueTableReviewLines,
  valueTableRules,
} from "@/server/application/value-table-prompt";

const FILE = "/data/runs/run-1/value-table.md";

describe("valueTableRules", () => {
  test("asks for the table at the path, before the code", () => {
    expect(valueTableRules(FILE)[0]).toContain(
      `コードを書く前に、その値をすべて表にして、\`${FILE}\` に Markdown で書いてください。`,
    );
  });

  test("says how long the table may be", () => {
    expect(valueTableRules(FILE)[0]).toContain(
      `${VALUE_TABLE_MAX_LENGTH}文字まで`,
    );
  });

  test("asks to note what was done for each row that needs care, after the code", () => {
    expect(valueTableRules(FILE)[0]).toContain(
      "実装を終えたら、「要注意」の行ごとに、対応した場所か、対応しない理由を書き足してください。",
    );
  });

  test("asks nothing without a path", () => {
    expect(valueTableRules(undefined)).toEqual([]);
  });
});

describe("valueTableReviewLines", () => {
  test("tells the reader where the table is", () => {
    expect(valueTableReviewLines(FILE)[0]).toContain(`(${FILE})`);
  });

  test("tells the reader not to trust the table", () => {
    expect(valueTableReviewLines(FILE)[0]).toContain("正しいとは限りません。");
  });

  test("says nothing without a table", () => {
    expect(valueTableReviewLines(undefined)).toEqual([]);
  });
});
