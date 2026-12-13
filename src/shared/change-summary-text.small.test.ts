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
  flags: [],
};

describe("changeSummaryLine", () => {
  test("says the number of files and the lines that were added and deleted", () => {
    expect(changeSummaryLine(SIZE)).toBe("変更 12 ファイル（+340 −45）");
  });

  test("says how many files had no line count", () => {
    expect(changeSummaryLine({ ...SIZE, binaryFileCount: 2 })).toBe(
      "変更 12 ファイル（+340 −45、行を数えないファイル 2 件）",
    );
  });

  test("says the reason of each kind with how many matched", () => {
    const summary: ChangeSummaryView = {
      ...SIZE,
      flags: [
        { reason: "依存の宣言かロックファイルを変えた", count: 2 },
        { reason: "DB の migration を変えた", count: 1 },
      ],
    };

    expect(changeSummaryLine(summary)).toBe(
      "変更 12 ファイル（+340 −45） · 人の確認が要る変更: 依存の宣言かロックファイルを変えた（2 件） / DB の migration を変えた（1 件）",
    );
  });
});
