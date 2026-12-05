import type { Factory } from "@/client/features/factory/api/factory-api";
import { formatMonthDay } from "@/client/lib/reset-time";

/** 期限の何ミリ秒前から、期限が近いと知らせるか(7日)。 */
export const LOGIN_WARNING_MS = 7 * 24 * 60 * 60 * 1000;

/** claude のログインの状態。 */
export type LoginState = "logged_in" | "expiring" | "expired" | "logged_out";

/**
 * claude のログインの状態を決める。期限の7日前から `expiring`。
 *
 * 期限が分からないログインは、切れていないものとして扱う。サーバーも同じ扱いで着手を判断する。
 *
 * @param login ファクトリーの状態にあるログイン。期限は ISO の文字列。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns ログインの状態。
 */
export function loginState(login: Factory["login"], now: number): LoginState {
  if (!login.loggedIn) return "logged_out";
  if (login.expiresAt === null) return "logged_in";
  const remaining = Date.parse(login.expiresAt) - now;
  if (remaining <= 0) return "expired";
  return remaining <= LOGIN_WARNING_MS ? "expiring" : "logged_in";
}

// ログインしている間の期限は、年まで書く。期限は先にあり、年をまたぐこともあるため。
const FULL_DATE_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "long",
  day: "numeric",
});

/**
 * 設定の画面に出す、claude のログインの状態の文を作る。状態の決め方は `loginState`。
 *
 * @param login ファクトリーの状態にあるログイン。期限は ISO の文字列。
 * @param now 今の時刻。期限の判断に使う。日付は、表示する場所の時間帯で書く。
 * @returns 日本語の文。隣の「最後に見た使用率: …」と揃えるため、文末に「。」を付けない。
 */
export function loginSentence(login: Factory["login"], now: Date): string {
  const state = loginState(login, now.getTime());
  if (state === "logged_out") return "ログインしていません";
  if (state === "expired") return "ログインの期限が切れました";
  // 期限が分からないログインは、切れていないものとして扱う(`loginState`)。
  if (login.expiresAt === null) return "ログインしています";
  const at = new Date(login.expiresAt);
  return state === "expiring"
    ? `ログインの期限が ${formatMonthDay(at)} に切れます`
    : `ログインしています（期限: ${FULL_DATE_FORMAT.format(at)}）`;
}
