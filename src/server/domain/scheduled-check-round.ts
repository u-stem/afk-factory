/**
 * 定期の確認の1回の結果の一覧。
 *
 * - `passed`: コマンドが 0 で終わった
 * - `failed`: コマンドが 0 で終わらなかったか、流すところまで進めなかった
 * - `interrupted`: Mac のスリープかサーバーの停止で、途中で途切れた。確認の結果ではない
 *
 * 語は、足すだけで消さない。前の版が保存した結果を、後の版も読むため。
 */
export const SCHEDULED_CHECK_OUTCOMES = [
  "passed",
  "failed",
  "interrupted",
] as const;

/** 定期の確認の1回の結果。 */
export type ScheduledCheckOutcome = (typeof SCHEDULED_CHECK_OUTCOMES)[number];

/**
 * 人が動くまで流せない理由の一覧。語は、足すだけで消さない。
 *
 * - `command_changed`: 登録のコマンドが、人の認めたものと違う
 * - `config_invalid`: 設定のファイルの形が正しくない
 */
export const SCHEDULED_CHECK_BLOCKS = [
  "command_changed",
  "config_invalid",
] as const;

/** 人が動くまで流せない理由。 */
export type ScheduledCheckBlock = (typeof SCHEDULED_CHECK_BLOCKS)[number];

/** 1回に掛ける時間の上限(ミリ秒)。`setup` は、すべてのコマンドを合わせた長さ。 */
export const SCHEDULED_CHECK_TIMEOUTS_MS = {
  setup: 10 * 60 * 1000,
  command: 30 * 60 * 1000,
} as const;

/** 流す時刻の元になる3つの時刻。どれか1つでも過ぎたら、1回だけ流す。 */
type DueTimes = {
  /** 間隔で決まる、次の時刻。 */
  readonly nextDueAt: Date | null;
  /** 人が「すぐに流す」を押した時刻。 */
  readonly requestedAt: Date | null;
  /** 途切れた回を流し直す時刻。 */
  readonly retryAt: Date | null;
};

/** 画面に出す、流した様子。 */
export type ScheduledCheckProgress = {
  readonly nextDueAt: Date | null;
  /** 流している最中か、すぐに流すよう頼まれて待っているか。どちらでもなければ null。 */
  readonly activity: "running" | "requested" | null;
  /** 最後に終えた回。まだ流していなければ null。 */
  readonly last: {
    readonly finishedAt: Date;
    readonly outcome: ScheduledCheckOutcome;
  } | null;
};

/**
 * 流す時刻が来たか。
 *
 * @param times 3つの時刻。
 * @param now 今の時刻。
 */
export function isScheduledCheckDue(times: DueTimes, now: Date): boolean {
  return [times.nextDueAt, times.requestedAt, times.retryAt].some(
    (at) => at !== null && at.getTime() <= now.getTime(),
  );
}

/**
 * 途切れた回の後の扱いを決める。流し直すのは1回だけで、続けて途切れたら、次の予定を待つ。
 *
 * @param interruptions この回より前に、続けて途切れた回数。
 * @param now 途切れたと分かった時刻。
 * @returns 流し直す時刻(流し直さなければ null)と、次の回に渡す、続けて途切れた回数。
 */
export function afterInterruption(
  interruptions: number,
  now: Date,
): { readonly retryAt: Date | null; readonly interruptions: number } {
  return interruptions === 0
    ? { retryAt: now, interruptions: 1 }
    : { retryAt: null, interruptions: 0 };
}
