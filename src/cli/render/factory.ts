import type { Factory } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { attentionText, IDLE_TEXTS } from "@/cli/labels";
import { formatDate, formatReleaseTime } from "@/cli/lib/date-format";
import { toOneLine } from "@/cli/lib/text";
import { type Cell, formatPairs } from "@/cli/table";

/** 期限の何ミリ秒前から、期限が近いと知らせるか(7日)。画面と同じ値である。 */
const LOGIN_WARNING_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * claude のログインの状態を、画面の設定と同じ文にする。
 *
 * 期限が分からないログインは、切れていないものとして扱う。サーバーも同じ扱いで着手を判断する。
 *
 * @param login ファクトリーの状態にあるログイン。
 * @param env 今の時刻と時間帯。
 */
export function loginSentence(
  login: Factory["login"],
  env: Pick<RenderEnv, "now" | "timeZone">,
): string {
  if (!login.loggedIn) return "ログインしていません";
  if (login.expiresAt === null) return "ログインしています";
  const at = new Date(login.expiresAt);
  const remaining = at.getTime() - env.now.getTime();
  if (remaining <= 0) return "ログインの期限が切れました";
  const date = formatDate(at, env.now, env.timeZone);
  return remaining <= LOGIN_WARNING_MS
    ? `ログインの期限が ${date} に切れます`
    : `ログインしています（期限: ${date}）`;
}

/**
 * 着手しなかった理由を、画面のファクトリーの知らせと同じ文にする。
 *
 * 自動進行が入っているときだけ、理由を文にする。
 *
 * @param factory ファクトリーの状態。
 * @param env 今の時刻と時間帯。
 * @returns 文。伝える理由がなければ undefined。
 */
export function idleText(
  factory: Factory,
  env: Pick<RenderEnv, "now" | "timeZone">,
): string | undefined {
  if (!factory.settings.autoRun) return undefined;
  const reason = factory.idleReason;
  switch (reason) {
    case "usage_limited": {
      const endsAt = factory.usageLimitEndsAt;
      return endsAt === null
        ? "利用の上限に達しました"
        : `利用の上限に達しました。${formatReleaseTime(new Date(endsAt), env.now, env.timeZone)} に再開します。`;
    }
    case "usage_threshold": {
      const resetsAt = factory.usage?.fiveHourResetsAt ?? null;
      return resetsAt === null
        ? "枠の残りを取っておくため、待っています"
        : `枠の残りを取っておくため、${formatReleaseTime(new Date(resetsAt), env.now, env.timeZone)} まで待ちます`;
    }
    case "review_backlog":
      return `確認待ちが ${factory.inReviewCount} 件あるため、待っています`;
    case "gh_not_logged_in":
    case "leak_scanner_missing":
    case "gh_missing":
    case "gh_unexpected":
    case "gh_timeout":
    case "gh_network":
    case "gh_rate_limited":
    case "gh_token_rejected":
      return IDLE_TEXTS[reason];
    // ログインの問題は、ログインの行に出る。
    case "not_logged_in":
    case "login_expired":
    case "auto_run_off":
    case "busy":
    case "nothing_to_start":
    case null:
      return undefined;
  }
}

/**
 * ファクトリーの状態を、読む形にする。
 *
 * 人の出番(ブラウザの通知と同じ文)は、下に並べる。
 * 着手しなかった理由が人の出番にも入っているときは、人の出番だけに書く。
 * 人の出番の題と文には、項目のタイトルが入るので、制御文字を除く。
 *
 * @param factory ファクトリーの状態。
 * @param env 端末の状態と時刻。
 * @returns 出力する行。
 */
export function renderStatus(factory: Factory, env: RenderEnv): string[] {
  const { style } = env;
  const pairs: (readonly [Cell, Cell])[] = [];
  const add = (label: string, value: string | undefined) => {
    if (value !== undefined) {
      pairs.push([{ text: label, paint: style.dim }, { text: value }]);
    }
  };
  add("自動進行", factory.settings.autoRun ? "入" : "切");
  add("ログイン", loginSentence(factory.login, env));
  add("ファクトリー", factory.running ? "動いています" : "動いていません");
  add("確認待ち", `${factory.inReviewCount} 件`);
  add("一時停止", `${factory.pausedCount} 件`);
  const idle = idleText(factory, env);
  const alreadyListed = factory.attention.some(
    (attention) => attention.key === `idle:${factory.idleReason}`,
  );
  add("着手しない理由", alreadyListed ? undefined : idle);
  const lines = formatPairs(pairs);
  if (factory.attention.length > 0) {
    lines.push("", style.bold("人の出番"));
    for (const attention of factory.attention) {
      const { title, body } = attentionText(attention);
      lines.push(`  ${toOneLine(title)}`, `    ${style.dim(toOneLine(body))}`);
    }
  }
  return lines;
}
