import { describe, expect, test } from "bun:test";

import { INVESTIGATION_REPORT_FORMAT } from "@/server/infrastructure/investigation-report";

import {
  INVESTIGATION_ITEMS,
  investigationOutputFor,
} from "./investigation-fixtures";

// 報告の中身を、サーバーが報告を整える形(`INVESTIGATION_REPORT_FORMAT`)に通す。
function parsed(title: string) {
  const output = investigationOutputFor(title);
  if (output.kind !== "structured") throw new Error("Expected a report");
  return INVESTIGATION_REPORT_FORMAT.parse(output.report);
}

describe("investigationOutputFor", () => {
  test("is in the asked shape for a title that has a report", () => {
    expect(parsed(INVESTIGATION_ITEMS.cart.title)).toMatchObject({
      unstructured: false,
    });
  });

  test("is plain text only for a title whose report has no shape", () => {
    expect(investigationOutputFor(INVESTIGATION_ITEMS.logging.title).kind).toBe(
      "plain",
    );
  });

  test("puts the plain text in the answer", () => {
    expect(investigationOutputFor(INVESTIGATION_ITEMS.logging.title)).toEqual({
      kind: "plain",
      text: expect.stringContaining("ログの形式"),
    });
  });

  test("is cut by the server when the report is longer than the limits", () => {
    expect(parsed(INVESTIGATION_ITEMS.long.title)).toMatchObject({
      truncated: true,
    });
  });

  test("is empty for the title that has no result", () => {
    expect(investigationOutputFor(INVESTIGATION_ITEMS.broken.title)).toEqual({
      kind: "plain",
      text: "",
    });
  });
});
