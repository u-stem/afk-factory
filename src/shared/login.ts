import type { Factory } from "@/shared/api-types";
import { formatDate } from "@/shared/date-format";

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

/**
 * 設定の画面に出す、claude のログインの状態の文を作る。状態の決め方は `loginState`。
 *
 * @param login ファクトリーの状態にあるログイン。期限は ISO の文字列。
 * @param now 今の時刻。期限の判断に使う。
 * @param timeZone 日付を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 日本語の文。隣の使用率の行（「5時間の枠: 34%」など）と揃えるため、文末に「。」を付けない。
 */
export function loginSentence(
  login: Factory["login"],
  now: Date,
  timeZone?: string,
): string {
  const state = loginState(login, now.getTime());
  if (state === "logged_out") return "ログインしていません";
  if (state === "expired") return "ログインの期限が切れました";
  // 期限が分からないログインは、切れていないものとして扱う(`loginState`)。
  if (login.expiresAt === null) return "ログインしています";
  const at = new Date(login.expiresAt);
  return state === "expiring"
    ? `ログインの期限が ${formatDate(at, now, timeZone)} に切れます`
    : `ログインしています（期限: ${formatDate(at, now, timeZone)}）`;
}
