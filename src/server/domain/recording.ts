import { isOneOf } from "@/server/domain/is-one-of";

/**
 * 録画の上限。設定にはしない。
 *
 * - `capMs`: コマンドを1回流す時間
 * - `maxBytes`: 録画のファイルの大きさ。GitHub が受け取る動画の上限は、所有者のプランで変わり、これより小さいことがある
 */
export const RECORDING_LIMITS = {
  capMs: 3 * 60_000,
  maxBytes: 50 * 1024 * 1024,
} as const;

/**
 * 録れなかった理由の値。
 *
 * - `no_script`: 台本が、普通のファイルとしてなかったので、流さなかった
 * - `command_failed`: コマンドが 0 以外で終わったか、コマンドを流す VM を使えなくなった
 * - `timed_out`: コマンドが時間の上限までに終わらなかった
 * - `time_short`: 実行の時間が足りず、流さなかったか、途中で実行の上限に達した
 * - `no_video`: 録画のファイルがないか、空か、普通のファイルでない。前の録画を消せず、流さなかったときも含む
 * - `too_large`: 録画のファイルが、大きさの上限を超えた
 * - `unreadable_record`: 保存した記録を読み戻せなかった(読み戻すときだけ付ける。書き込みでは使わない)
 */
const RECORDING_REASONS = [
  "no_script",
  "command_failed",
  "timed_out",
  "time_short",
  "no_video",
  "too_large",
  "unreadable_record",
] as const;

/** 録れなかった理由。 */
export type RecordingReason = (typeof RECORDING_REASONS)[number];

/** 値が `RecordingReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isRecordingReason(
  value: string | null,
): value is RecordingReason {
  return isOneOf(RECORDING_REASONS, value);
}

/**
 * 録画の記録。実行ごとに1件である。
 *
 * コマンドを流す前に、途中(`started`)の行を書き、終えたら結果(`finished`)に書き換える。
 */
export type RunRecording = {
  readonly runId: string;
  /** 録ったか、録ろうとした、検証済みの先頭のコミット。その実行が PR を作ったか、更新した時点の、PR の先頭である。 */
  readonly headSha: string;
  /** 始めた時刻。 */
  readonly createdAt: Date;
} & (
  | { readonly state: "started" }
  | ({
      readonly state: "finished";
      /** コマンドの後に、作業のフォルダを戻せず、まだ片づけていないか。省くと、片づいている。 */
      readonly needsRestore?: boolean;
    } & (
      | {
          /** 録れた。 */
          readonly outcome: "recorded";
          readonly reason: null;
        }
      | {
          readonly outcome: "not_recorded";
          readonly reason: RecordingReason;
        }
    ))
);

/**
 * 書き出された録画のファイルを、録れたものと見なせるかを答える。
 *
 * @param bytes 普通のファイルの大きさ(バイト)。ファイルがないか、普通のファイルでなければ undefined。
 * @returns 録れなかった理由。録れていれば undefined。
 */
export function videoProblem(
  bytes: number | undefined,
): RecordingReason | undefined {
  if (bytes === undefined || bytes === 0) return "no_video";
  return bytes > RECORDING_LIMITS.maxBytes ? "too_large" : undefined;
}
