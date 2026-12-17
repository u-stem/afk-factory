import { describe, expect, test } from "bun:test";

import { INVESTIGATION_REPORT_HEADINGS } from "@/shared/investigation-report-text";

describe("INVESTIGATION_REPORT_HEADINGS", () => {
  test("lists the headings in the order that the report shows them", () => {
    expect(Object.values(INVESTIGATION_REPORT_HEADINGS)).toEqual([
      "概要",
      "調べた範囲",
      "結論",
      "確かめていないこと",
      "次の一手",
      "調査内容",
      "参照",
    ]);
  });
});
