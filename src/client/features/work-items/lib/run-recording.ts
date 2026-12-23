import type { Run } from "@/client/features/work-items/api/work-items-api";

/** 実行の回に出す、操作の録画の記録。 */
export type RunRecordingRecord = NonNullable<Run["recording"]>;

/** 録れなかった理由の値。 */
export type RecordingReason = Extract<
  RunRecordingRecord,
  { readonly outcome: "not_recorded" }
>["reason"];

/** 録画の上に置く名前。後ろに、録ったコミットを添える。 */
export const RECORDING_LABEL = "操作の録画";

/** 録画を読めなかったときに、録画の代わりに出す文。 */
export const RECORDING_LOAD_FAILED_TEXT = "録画を読み込めませんでした";

/** 録画を読めなかったときに、文の横に置くボタンの文。 */
export const RECORDING_RELOAD_TEXT = "再読み込み";

// 理由の値ごとに決まった文。コマンドの出力は、混ぜない。
const REASON_TEXTS: Readonly<Record<RecordingReason, string>> = {
  no_script: "操作の台本がなかったため録画していません。",
  command_failed: "録画のコマンドが失敗したため録画を残せませんでした。",
  timed_out:
    "録画のコマンドが時間内に終わらなかったため録画を残せませんでした。",
  time_short: "実行の時間が足りなかったため録画を残せませんでした。",
  no_video: "録画のファイルを用意できなかったため録画を残せませんでした。",
  too_large: "録画のファイルが大きすぎたため録画を残せませんでした。",
  unreadable_record: "録画の記録を読めなかったため録画を表示できません。",
};

/**
 * 録れなかった理由を伝える1文。
 *
 * @param reason 録れなかった理由の値。
 */
export function recordingReasonText(reason: RecordingReason): string {
  return REASON_TEXTS[reason];
}

/**
 * 録画の、読み上げの名前。回が並ぶので、どの回の録画かを言う。
 *
 * @param attempt 実行の回数。
 */
export function recordingVideoLabel(attempt: number): string {
  return `${attempt}回目の${RECORDING_LABEL}`;
}
