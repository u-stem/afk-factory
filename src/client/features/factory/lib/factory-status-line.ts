import type { Factory } from "@/client/features/factory/api/factory-api";
import { loginState } from "@/client/features/factory/lib/login";
import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/client/lib/gh-failure-text";
import { formatMonthDay, formatResetTime } from "@/client/lib/reset-time";

/** サイドバーに出す状態の1行。 */
export type StatusLine = {
  readonly text: string;
  /** 行が指す先。なければ文だけ。 */
  readonly link:
    | { readonly to: "/items/$id"; readonly id: string }
    | { readonly to: "/settings" }
    | null;
};

const TO_SETTINGS = { to: "/settings" } as const;

// 着手しなかった理由のうち、自動進行が入っているときに文で伝えるもの。
function idleReasonLine(factory: Factory, now: Date): StatusLine | null {
  switch (factory.idleReason) {
    case "usage_limited": {
      // 解除の時刻は、サーバーが、最後の知らせと利用の上限で一時停止した実行から決める。起こし直しても消えないため。
      const endsAt = factory.usageLimitEndsAt;
      return {
        text:
          endsAt === null
            ? "利用の上限に達しました"
            : `利用の上限に達しました。${formatResetTime(new Date(endsAt), now)} に再開します。`,
        link: null,
      };
    }
    case "usage_threshold": {
      const resetsAt = factory.usage?.fiveHourResetsAt ?? null;
      return {
        text:
          resetsAt === null
            ? "枠の残りを取っておくため、待っています"
            : `枠の残りを取っておくため、${formatResetTime(new Date(resetsAt), now)} まで待ちます`,
        link: null,
      };
    }
    case "gh_not_logged_in":
      return { text: "gh にログインしてください", link: null };
    case "leak_scanner_missing":
      return { text: "gitleaks を入れてください", link: null };
    case "review_backlog":
      return {
        text: `確認待ちが ${factory.inReviewCount} 件あるため、待っています`,
        link: null,
      };
    case "gh_missing":
    case "gh_timeout":
    case "gh_network":
    case "gh_rate_limited":
    case "gh_unexpected":
      return { text: GH_QUERY_FAILURE_TEXTS[factory.idleReason], link: null };
    case "gh_token_rejected":
      return { text: GH_TOKEN_REJECTED_TEXT, link: null };
    default:
      return null;
  }
}

/**
 * サイドバーに出す、ファクトリーの状態の1行を決める。1つだけ出し、ログインの問題を一番先に出す。
 *
 * 優先の順: ログインなし、ログインの期限切れ、進行中、着手しない理由(自動進行が入っているときだけ)、ログインの期限が近い。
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
    return { text: "claude にログインしてください", link: TO_SETTINGS };
  }
  if (login === "expired") {
    return { text: "claude のログインの期限が切れました", link: TO_SETTINGS };
  }
  // 進行中の項目は、番号だけを出す。タイトルは2行に折り返し、どの画面でも場所を取るため。
  // 番号は残す。ほかの画面にいるときに、ファクトリーが動いていることと、着手できなかったこととを見分けるため。
  if (factory.running !== null) {
    const { id, number } = factory.running;
    return {
      text: `進行中: #${number}`,
      link: { to: "/items/$id", id },
    };
  }
  if (factory.settings.autoRun) {
    const line = idleReasonLine(factory, now);
    if (line !== null) return line;
  }
  if (login === "expiring" && factory.login.expiresAt !== null) {
    const date = formatMonthDay(new Date(factory.login.expiresAt));
    return {
      text: `claude のログインの期限が ${date} に切れます`,
      link: TO_SETTINGS,
    };
  }
  return null;
}
