import { describe, expect, test } from "bun:test";

import {
  type RecordingReason,
  recordingReasonText,
  recordingVideoLabel,
} from "@/client/features/work-items/lib/run-recording";

describe("recordingReasonText", () => {
  test.each<[RecordingReason, string]>([
    ["no_script", "操作の台本がなかったため録画していません。"],
    ["command_failed", "録画のコマンドが失敗したため録画を残せませんでした。"],
    [
      "timed_out",
      "録画のコマンドが時間内に終わらなかったため録画を残せませんでした。",
    ],
    ["time_short", "実行の時間が足りなかったため録画を残せませんでした。"],
    [
      "no_video",
      "録画のファイルを用意できなかったため録画を残せませんでした。",
    ],
    ["too_large", "録画のファイルが大きすぎたため録画を残せませんでした。"],
    ["unreadable_record", "録画の記録を読めなかったため録画を表示できません。"],
  ])("tells the reason in one fixed sentence (%s)", (reason, expected) => {
    expect(recordingReasonText(reason)).toBe(expected);
  });
});

describe("recordingVideoLabel", () => {
  test("names the attempt that the video belongs to", () => {
    expect(recordingVideoLabel(2)).toBe("2回目の操作の録画");
  });
});
