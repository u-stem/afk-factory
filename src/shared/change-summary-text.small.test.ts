import { describe, expect, test } from "bun:test";

import {
  changeSummaryLine,
  type ChangeSummaryView,
} from "@/shared/change-summary-text";

const SIZE: ChangeSummaryView = {
  fileCount: 12,
  addedLines: 340,
  deletedLines: 45,
  binaryFileCount: 0,
};

describe("changeSummaryLine", () => {
  test("says the number of files and the lines that were added and deleted", () => {
    expect(changeSummaryLine(SIZE)).toBe("変更12ファイル（+340 −45）");
  });

  test("says how many files had no line count", () => {
    expect(changeSummaryLine({ ...SIZE, binaryFileCount: 2 })).toBe(
      "変更12ファイル（+340 −45、行を数えないファイル2件）",
    );
  });
});
