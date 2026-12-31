import type { Schedule } from "@/server/domain/scheduled-check";
import type { ScheduledCheckReason } from "@/server/domain/scheduled-check-failure";

/**
 * 点検の1回の結果の一覧。
 *
 * - `passed`: コマンドが 0 で終わった
 * - `item_added`: コマンドが、新しいフォルダで流し直しても失敗したので、タスクを足した
 * - `previous_open`: 前に足したタスクが終わっていないので、流さなかったか、足さなかった
 * - `same_as_declined`: 流し直しても失敗したが、人が前に見送った問題と同じなので、足さなかった
 * - `unverified`: つながらないなどで、確かめられなかった。点検の結果ではない
 * - `cannot_run`: コマンドを終わりまで動かせなかった。訳は `ScheduledCheckReason` で添える
 * - `interrupted`: Mac のスリープかサーバーの停止で、途中で途切れた。点検の結果ではない
 * - `problem`: タスクを足さなかった前の版が書いた、流し直しても失敗した結果。今は書かない
 * - `failed`: 失敗を分けていなかった前の版が書いた結果。今は書かない
 *
 * 語は、足すだけで消さない。前の版が保存した結果を、後の版も読むため。
 */
export const SCHEDULED_CHECK_OUTCOMES = [
  "passed",
  "problem",
  "unverified",
  "cannot_run",
  "interrupted",
  "failed",
  "item_added",
  "previous_open",
  "same_as_declined",
] as const;

/** 点検の1回の結果。 */
export type ScheduledCheckOutcome = (typeof SCHEDULED_CHECK_OUTCOMES)[number];

/**
 * 設定のファイルのために流せない理由の一覧。ファイルを読んだときに決まる。
 *
 * - `command_changed`: 登録のコマンドが、人の認めたものと違う
 * - `config_invalid`: 設定のファイルの形が正しくない
 */
export const SCHEDULED_CHECK_CONFIG_BLOCKS = [
  "command_changed",
  "config_invalid",
] as const;

/** 設定のファイルのために流せない理由。 */
export type ScheduledCheckConfigBlock =
  (typeof SCHEDULED_CHECK_CONFIG_BLOCKS)[number];

/**
 * 点検で、人に知らせる理由の一覧。語は、足すだけで消さない。
 *
 * 設定のファイルの理由の間は、流れない。次の2つは、流した結果で決まり、次の時刻にはまた流す。
 *
 * - `cannot_run`: 最後の回が、動かせなかった
 * - `unverified`: 流し直しても確かめられない回が、続いた
 */
export const SCHEDULED_CHECK_BLOCKS = [
  ...SCHEDULED_CHECK_CONFIG_BLOCKS,
  "cannot_run",
  "unverified",
] as const;

/** 点検で、人に知らせる理由。 */
export type ScheduledCheckBlock = (typeof SCHEDULED_CHECK_BLOCKS)[number];

/** 1回に掛ける時間の上限(ミリ秒)。`setup` は、すべてのコマンドを合わせた長さ。 */
export const SCHEDULED_CHECK_TIMEOUTS_MS = {
  setup: 10 * 60 * 1000,
  command: 30 * 60 * 1000,
} as const;

/** 1つの登録に残す、結果の件数。毎日の点検で、10日分になる。これより古い結果は消す。 */
export const SCHEDULED_CHECK_RESULTS_KEPT = 10;

/** 流す時刻の元になる3つの時刻。どれか1つでも過ぎたら、1回だけ流す。 */
type DueTimes = {
  /** 間隔で決まる、次の時刻。 */
  readonly nextDueAt: Date | null;
  /** 人が「今すぐ点検」を押した時刻か、既定のブランチの CI が落ちたと分かった時刻。 */
  readonly requestedAt: Date | null;
  /** 途切れた回か、確かめられなかった回を流し直す時刻。 */
  readonly retryAt: Date | null;
};

/** 画面に出す、流した様子。 */
export type ScheduledCheckProgress = {
  /** 次に流す時刻。流し直しを待っていれば、その時刻。 */
  readonly nextDueAt: Date | null;
  /** 流している最中か、すぐに流すよう頼まれて待っているか。どちらでもなければ null。 */
  readonly activity: "running" | "requested" | null;
  /** 最後に終えた回。まだ流していなければ null。 */
  readonly last: {
    readonly finishedAt: Date;
    readonly outcome: ScheduledCheckOutcome;
    /** 動かせなかった訳。ほかの結果では null。 */
    readonly reason: ScheduledCheckReason | null;
  } | null;
  /** 人に知らせている理由。知らせていなければ null。後の回の結果(`last`)が替わっても、解けるまで残る。 */
  readonly block: ScheduledCheckBlock | null;
};

/** 履歴に残す、1つの予定の結果。流し直した予定は、最後の回の結果になる。 */
export type ScheduledCheckResult = NonNullable<
  ScheduledCheckProgress["last"]
> & {
  /** 通し番号。大きいほど新しい。 */
  readonly id: number;
  /** 足したタスク。足していないか、タスクを消していれば null。 */
  readonly workItem: { readonly id: string; readonly number: number } | null;
};

/** 結果ごとの、流れた点検の件数。 */
export type ScheduledCheckCount = {
  readonly outcome: ScheduledCheckOutcome;
  /** 1 以上。 */
  readonly count: number;
};

/**
 * 流れた点検を、結果ごとに数える。
 *
 * 前のタスクを待った回(`previous_open`)は、ふつうはコマンドを流していないので、数えない。
 * 流した後に、前のタスクが開き直されて足さなかった回も、同じ語で残り、見分けられないので、数えない。
 *
 * @param outcomes 1つの予定につき1つの結果。
 * @returns 1件以上ある結果の件数。見せる順は、`src/shared/scheduled-check-text.ts` が決める。
 */
export function countScheduledChecks(
  outcomes: readonly ScheduledCheckOutcome[],
): readonly ScheduledCheckCount[] {
  return SCHEDULED_CHECK_OUTCOMES.flatMap((outcome) => {
    const count = outcomes.filter((each) => each === outcome).length;
    return outcome === "previous_open" || count === 0
      ? []
      : [{ outcome, count }];
  });
}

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

/** 確かめられなかった回を流し直すまでの長さ(ミリ秒)。この数だけ流し直したら、次の予定を待つ。 */
const SCHEDULED_CHECK_RETRY_DELAYS_MS = [
  60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
] as const;

/**
 * 流し直しても確かめられない回が、何回続いたら人に知らせるか。
 *
 * 間隔が長いほど少なくする。同じ数にすると、毎月の点検では、気づくのが何か月も後になるため。
 */
const UNVERIFIED_ROUNDS_TO_TELL = {
  daily: 3,
  weekly: 2,
  monthly: 1,
} as const satisfies Record<Schedule["cadence"], number>;

/** 1つの点検の、続いている回数。 */
export type ScheduledCheckStreaks = {
  /** 続けて途切れた回数。 */
  readonly interruptions: number;
  /** この予定の分で、確かめられずに流し直した回数。 */
  readonly networkAttempts: number;
  /** 流し直しても確かめられなかった予定の、続いた数。 */
  readonly unverifiedRounds: number;
};

/**
 * 回の終わり方。
 *
 * - `skipped`: 流してはいけないと分かって、流さずに終えた
 * - `postponed`: 失敗を確かめる2回目を流せず、1回目からやり直すことにした
 */
export type ScheduledCheckEnd =
  | {
      readonly kind:
        | "passed"
        | "previous_open"
        | "same_as_declined"
        | "unverified"
        | "interrupted"
        | "skipped"
        | "postponed";
    }
  | { readonly kind: "item_added"; readonly workItemId: string }
  | { readonly kind: "cannot_run"; readonly reason: ScheduledCheckReason };

/** 終えた回から、行に書くこと。 */
export type ScheduledCheckSettlement = ScheduledCheckStreaks & {
  /** 履歴に書く結果。null なら、書かない。 */
  readonly last:
    | (Omit<NonNullable<ScheduledCheckProgress["last"]>, "finishedAt"> & {
        /** 足したタスクの ID。`item_added` のほかは null。 */
        readonly workItemId: string | null;
      })
    | null;
  /** 流し直すまでの長さ(ミリ秒)。すぐなら 0、流し直さなければ null。 */
  readonly retryInMs: number | null;
  /** 人に知らせる理由。null なら消し、`keep` なら変えない。 */
  readonly block:
    Exclude<ScheduledCheckBlock, ScheduledCheckConfigBlock> | "keep" | null;
};

/** 続いている回数がないこと。 */
export const NO_STREAKS = {
  interruptions: 0,
  networkAttempts: 0,
  unverifiedRounds: 0,
} as const satisfies ScheduledCheckStreaks;

/**
 * 途切れた回から、行に書くことを決める。流し直すのは1回だけで、続けて途切れたら、次の予定を待つ。
 *
 * @param streaks この回より前の、続いている回数。
 */
export function settleInterrupted(
  streaks: ScheduledCheckStreaks,
): ScheduledCheckSettlement {
  const again = streaks.interruptions === 0;
  return {
    interruptions: again ? 1 : 0,
    networkAttempts: again ? streaks.networkAttempts : 0,
    unverifiedRounds: streaks.unverifiedRounds,
    last: { outcome: "interrupted", reason: null, workItemId: null },
    retryInMs: again ? 0 : null,
    block: "keep",
  };
}

/**
 * 終えた回から、結果、流し直すまでの長さ、続いた回数、人に知らせる理由を決める。
 *
 * - 途切れた回の決まりは、`settleInterrupted` にある
 * - 確かめられなかった回は、`SCHEDULED_CHECK_RETRY_DELAYS_MS` の間を空けて流し直す。使い切ったら、確かめられない予定の数を1つ増やす
 * - 前のタスクを待つ回は、確かめていないので、確かめられない予定の数を変えない
 * - 知らせる理由は、確かめられるまで残す。確かめられない1回では、前の理由が解けたか分からないため
 *
 * @param end 回の終わり方。
 * @param streaks この回より前の、続いている回数。
 * @param cadence 流す間隔。
 */
export function settleRound(
  end: ScheduledCheckEnd,
  streaks: ScheduledCheckStreaks,
  cadence: Schedule["cadence"],
): ScheduledCheckSettlement {
  switch (end.kind) {
    case "passed":
    case "item_added":
    case "same_as_declined":
      return {
        ...NO_STREAKS,
        last: {
          outcome: end.kind,
          reason: null,
          workItemId: end.kind === "item_added" ? end.workItemId : null,
        },
        retryInMs: null,
        block: null,
      };
    case "previous_open":
      return {
        ...NO_STREAKS,
        unverifiedRounds: streaks.unverifiedRounds,
        last: { outcome: end.kind, reason: null, workItemId: null },
        retryInMs: null,
        block: "keep",
      };
    case "cannot_run":
      return {
        ...NO_STREAKS,
        last: { outcome: end.kind, reason: end.reason, workItemId: null },
        retryInMs: null,
        block: "cannot_run",
      };
    case "unverified":
      return settleUnverified(streaks, cadence);
    case "interrupted":
      return settleInterrupted(streaks);
    case "skipped":
      return { ...NO_STREAKS, last: null, retryInMs: null, block: "keep" };
    case "postponed":
      return { ...streaks, last: null, retryInMs: 0, block: "keep" };
  }
}

function settleUnverified(
  { networkAttempts, unverifiedRounds }: ScheduledCheckStreaks,
  cadence: Schedule["cadence"],
): ScheduledCheckSettlement {
  const last = {
    outcome: "unverified",
    reason: null,
    workItemId: null,
  } as const;
  const delay = SCHEDULED_CHECK_RETRY_DELAYS_MS[networkAttempts];
  if (delay !== undefined) {
    return {
      interruptions: 0,
      networkAttempts: networkAttempts + 1,
      unverifiedRounds,
      last,
      retryInMs: delay,
      block: "keep",
    };
  }
  const rounds = unverifiedRounds + 1;
  return {
    interruptions: 0,
    networkAttempts: 0,
    unverifiedRounds: rounds,
    last,
    retryInMs: null,
    block: rounds >= UNVERIFIED_ROUNDS_TO_TELL[cadence] ? "unverified" : "keep",
  };
}
