import type { Factory } from "@/client/features/factory/api/factory-api";
import { loginState } from "@/client/features/factory/lib/login";
import { formatDate, formatReleaseTime } from "@/client/lib/date-format";
import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/client/lib/gh-failure-text";
import { START_BLOCKED_TEXTS } from "@/client/lib/start-blocked-text";

/**
 * 知らせの重さ。アイコンと文字の濃さを決める。色では分けない。
 *
 * - `action`: 人が何かをしないと進まない
 * - `waiting`: 時間が経てば、人の手を借りずに解ける
 * - `notice`: 今は止まっていないが、近いうちに手が要る
 */
export type StatusTone = "action" | "waiting" | "notice";

/** ファクトリーの知らせに出す1行。 */
export type StatusLine = {
  readonly text: string;
  /** 行が指す先。なければ文だけ。 */
  readonly link: { readonly to: "/settings" } | null;
  readonly tone: StatusTone;
};

const TO_SETTINGS = { to: "/settings" } as const;

// 着手しなかった理由のうち、自動進行が入っているときに文で伝えるもの。
// 理由を足したら、ここで文と重さを決めるまで型検査が通らない(重さの振り分けは、サーバーの `classifyIdleReason` と揃える。ただし確認待ちは、人の確認を待つので `action` にする)。
function idleReasonLine(factory: Factory, now: Date): StatusLine | null {
  switch (factory.idleReason) {
    case "usage_limited": {
      // 解除の時刻は、サーバーが、最後の知らせと利用の上限で一時停止した実行から決める。起こし直しても消えないため。
      const endsAt = factory.usageLimitEndsAt;
      return {
        text:
          endsAt === null
            ? "利用の上限に達しました"
            : `利用の上限に達しました。${formatReleaseTime(new Date(endsAt), now)} に再開します。`,
        link: null,
        tone: "waiting",
      };
    }
    case "usage_threshold": {
      const resetsAt = factory.usage?.fiveHourResetsAt ?? null;
      return {
        text:
          resetsAt === null
            ? "枠の残りを取っておくため、待っています"
            : `枠の残りを取っておくため、${formatReleaseTime(new Date(resetsAt), now)} まで待ちます`,
        link: null,
        tone: "waiting",
      };
    }
    case "gh_not_logged_in":
      return {
        text: START_BLOCKED_TEXTS.gh_not_logged_in,
        link: null,
        tone: "action",
      };
    case "leak_scanner_missing":
      return {
        text: START_BLOCKED_TEXTS.leak_scanner_missing,
        link: null,
        tone: "action",
      };
    case "review_backlog":
      return {
        text: `確認待ちが ${factory.inReviewCount} 件あるため、待っています`,
        link: null,
        tone: "action",
      };
    case "gh_missing":
    case "gh_unexpected":
      return {
        text: GH_QUERY_FAILURE_TEXTS[factory.idleReason],
        link: null,
        tone: "action",
      };
    case "gh_timeout":
    case "gh_network":
    case "gh_rate_limited":
      return {
        text: GH_QUERY_FAILURE_TEXTS[factory.idleReason],
        link: null,
        tone: "waiting",
      };
    case "gh_token_rejected":
      return { text: GH_TOKEN_REJECTED_TEXT, link: null, tone: "action" };
    // ログインの問題は、理由より先に、ログインの状態から決める。着手しない理由が出るのは、自動進行が入っているときだけ。
    case "not_logged_in":
    case "login_expired":
    case "auto_run_off":
    case "busy":
    case "nothing_to_start":
    case null:
      return null;
  }
}

/**
 * ファクトリーの知らせに出す1行を決める。1つだけ出し、ログインの問題を一番先に出す。
 *
 * 優先の順: ログインなし、ログインの期限切れ、着手しない理由(自動進行が入っているときだけ)、ログインの期限が近い。
 * 進行中の項目は出さない。自動進行を止めても進行中の項目は最後まで進み、進んでいることは一覧の進行中の区切りで見えるため。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。
 * @param now 今の時刻。ログインの期限の判断と、解除の時刻の書き方(今日か)に使う。
 * @returns 出す行。伝えることがなければ null。
 */
export function factoryStatusLine(
  factory: Factory,
  now: Date,
): StatusLine | null {
  const login = loginState(factory.login, now.getTime());
  if (login === "logged_out") {
    return {
      text: START_BLOCKED_TEXTS.not_logged_in,
      link: TO_SETTINGS,
      tone: "action",
    };
  }
  if (login === "expired") {
    return {
      text: START_BLOCKED_TEXTS.login_expired,
      link: TO_SETTINGS,
      tone: "action",
    };
  }
  if (factory.settings.autoRun) {
    const line = idleReasonLine(factory, now);
    if (line !== null) return line;
  }
  if (login === "expiring" && factory.login.expiresAt !== null) {
    const date = formatDate(new Date(factory.login.expiresAt), now);
    return {
      text: `claude のログインの期限が ${date} に切れます`,
      link: TO_SETTINGS,
      tone: "notice",
    };
  }
  return null;
}
