import type { Factory } from "@/shared/api-types";
import { formatReleaseTime } from "@/shared/date-format";
import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/shared/gh-failure-text";
import {
  reviewBacklogText,
  START_BLOCKED_TEXTS,
} from "@/shared/start-blocked-text";
import { usageWindowLabel } from "@/shared/usage-window-label";

/**
 * `idleStatus` が読むファクトリーの状態。
 *
 * 配列を読まないので、CLI が洗った値(`Safe`、配列が読み取り専用)も、画面の値も受けられる。
 */
export type IdleStatusSource = Pick<
  Factory,
  | "idleReason"
  | "inReviewCount"
  | "awaitingInputCount"
  | "gateReviewCount"
  | "usageLimitEndsAt"
  | "update"
> & {
  readonly settings: Pick<Factory["settings"], "autoRun">;
  readonly usage: {
    readonly status: string;
    readonly resetsAt: string | null;
    readonly limitType: string | null;
  } | null;
  readonly usageBlockingWindow: {
    readonly key: string;
    readonly resetsAt: string;
  } | null;
};

/**
 * 更新の準備のために、新しい作業の開始を止めているときの文。画面のファクトリーの知らせと、`afkctl status` が同じ文を使う。
 *
 * 止めていることは、着手しなかった理由(`idleStatus`)ではなく、止めている印(`Factory.hold`)から決める。
 */
export const HOLD_TEXT = "更新の準備のため、新しい作業の開始を止めています";

/**
 * 自動の更新のために、新しい着手を控えている間の文を決める。画面のファクトリーの知らせと、`afkctl` が同じ文を使う。
 *
 * 控えているかは、着手しなかった理由(`update_pending`)から決める。
 * 入れる版は、更新の状態が新しい版を示しているときだけ書く。読み違えた版を書かないため。
 *
 * @param factory ファクトリーの状態。
 * @returns 文。控えていなければ undefined。
 */
export function updatePendingText(
  factory: Pick<IdleStatusSource, "idleReason" | "update">,
): string | undefined {
  return factory.idleReason === "update_pending"
    ? pendingText(factory.update)
    : undefined;
}

function pendingText(update: IdleStatusSource["update"]): string {
  const version = update.kind === "available" ? `（${update.tag}）` : "";
  return `新しいバージョン${version}に更新するため、動いている作業が終わるまで着手を控えています`;
}

/**
 * 知らせの重さ。アイコンと文字の濃さを決める。色では分けない。
 *
 * - `action`: 人が何かをしないと進まない
 * - `waiting`: 時間が経てば、人の手を借りずに解ける
 * - `notice`: 今は止まっていないが、近いうちに手が要る
 */
export type StatusTone = "action" | "waiting" | "notice";

/** 着手しなかった理由の文と、その重さ。 */
export type IdleStatus = {
  readonly text: string;
  readonly tone: StatusTone;
};

// 利用の上限に達したことを書く文。
// 枠の名前は、最後の知らせが上限への到達で、元の枠が分かり、その枠の解除の時刻が、再開の時刻と同じときだけ書く。
// 再開の時刻は、一時停止した実行など、ほかの上限から決まることもあり、その枠が再開を決めているとは限らないため。
function limitReachedText(
  usage: IdleStatusSource["usage"],
  endsAt: string | null,
): string {
  if (
    usage?.status === "rejected" &&
    usage.limitType !== null &&
    usage.resetsAt !== null &&
    endsAt !== null &&
    new Date(usage.resetsAt).getTime() === new Date(endsAt).getTime()
  ) {
    return `${usageWindowLabel(usage.limitType)}の上限に達しました`;
  }
  return USAGE_LIMIT_REACHED_TEXT;
}

/** 使用率が新しく着手しない値以上のとき、どの枠か分からないときの文。 */
export const USAGE_THRESHOLD_WAIT_TEXT =
  "利用の枠の残りを取っておくため、待っています";

/** 利用の上限に達したとき、どの枠か分からないときの文。 */
export const USAGE_LIMIT_REACHED_TEXT = "利用の上限に達しました";

/**
 * 着手しなかった理由を、文と重さにする。
 *
 * 自動進行が入っているときだけ、理由を文にする。切れているときは、着手しないのが当然なので、伝えることがない。
 * 理由を足したら、ここで文と重さを決めるまで型検査が通らない(重さの振り分けは、サーバーの `classifyIdleReason` と揃える。ただし確認待ちは、人の確認を待つので `action` にする)。
 *
 * @param factory ファクトリーの状態。
 * @param now 今の時刻。解除の時刻の書き方(今日か)に使う。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 文と重さ。伝える理由がなければ null。
 */
export function idleStatus(
  factory: IdleStatusSource,
  now: Date,
  timeZone?: string,
): IdleStatus | null {
  // 更新を待つことは、自動進行が切れていても伝える。人が頼んだ作業(再開、修正の依頼)も、更新を待って始まらないため。
  if (factory.idleReason === "update_pending") {
    return { text: pendingText(factory.update), tone: "waiting" };
  }
  if (!factory.settings.autoRun) return null;
  switch (factory.idleReason) {
    case "usage_limited": {
      // 解除の時刻は、サーバーが、最後の知らせと利用の上限で一時停止した実行から決める。起こし直しても消えないため。
      const endsAt = factory.usageLimitEndsAt;
      const reached = limitReachedText(factory.usage, endsAt);
      return {
        text:
          endsAt === null
            ? reached
            : `${reached}。${formatReleaseTime(new Date(endsAt), now, timeZone)} に再開します。`,
        tone: "waiting",
      };
    }
    case "usage_threshold": {
      const blocking = factory.usageBlockingWindow;
      return {
        text:
          blocking === null
            ? USAGE_THRESHOLD_WAIT_TEXT
            : `${usageWindowLabel(blocking.key)}の残りを取っておくため、${formatReleaseTime(new Date(blocking.resetsAt), now, timeZone)} まで待ちます`,
        tone: "waiting",
      };
    }
    case "gh_not_logged_in":
      return { text: START_BLOCKED_TEXTS.gh_not_logged_in, tone: "action" };
    case "leak_scanner_missing":
      return { text: START_BLOCKED_TEXTS.leak_scanner_missing, tone: "action" };
    case "review_backlog":
      return {
        text: reviewBacklogText(
          factory.inReviewCount,
          factory.awaitingInputCount,
          factory.gateReviewCount,
        ),
        tone: "action",
      };
    case "gh_missing":
    case "gh_unexpected":
      return {
        text: GH_QUERY_FAILURE_TEXTS[factory.idleReason],
        tone: "action",
      };
    case "gh_timeout":
    case "gh_network":
    case "gh_rate_limited":
      return {
        text: GH_QUERY_FAILURE_TEXTS[factory.idleReason],
        tone: "waiting",
      };
    case "gh_token_rejected":
      return { text: GH_TOKEN_REJECTED_TEXT, tone: "action" };
    // 止めていることは、理由ではなく、止めている印(`hold`)から決める。自動進行が切れていても伝えるため(`factoryStatusLine`)。
    case "held":
    // ログインの問題は、理由より先に、ログインの状態から決める。
    case "not_logged_in":
    case "login_expired":
    case "auto_run_off":
    case "busy":
    case "nothing_to_start":
    case null:
      return null;
  }
}
