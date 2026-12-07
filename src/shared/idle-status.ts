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
  factory: Factory,
  now: Date,
  timeZone?: string,
): IdleStatus | null {
  if (!factory.settings.autoRun) return null;
  switch (factory.idleReason) {
    case "usage_limited": {
      // 解除の時刻は、サーバーが、最後の知らせと利用の上限で一時停止した実行から決める。起こし直しても消えないため。
      const endsAt = factory.usageLimitEndsAt;
      return {
        text:
          endsAt === null
            ? "利用の上限に達しました"
            : `利用の上限に達しました。${formatReleaseTime(new Date(endsAt), now, timeZone)} に再開します。`,
        tone: "waiting",
      };
    }
    case "usage_threshold": {
      const resetsAt = factory.usage?.fiveHourResetsAt ?? null;
      return {
        text:
          resetsAt === null
            ? "5時間の枠の残りを取っておくため、待っています"
            : `5時間の枠の残りを取っておくため、${formatReleaseTime(new Date(resetsAt), now, timeZone)} まで待ちます`,
        tone: "waiting",
      };
    }
    case "gh_not_logged_in":
      return { text: START_BLOCKED_TEXTS.gh_not_logged_in, tone: "action" };
    case "leak_scanner_missing":
      return { text: START_BLOCKED_TEXTS.leak_scanner_missing, tone: "action" };
    case "review_backlog":
      return {
        text: reviewBacklogText(factory.inReviewCount),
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
