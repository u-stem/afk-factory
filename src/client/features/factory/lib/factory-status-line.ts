import type { Factory } from "@/client/features/factory/api/factory-api";
import { formatDate } from "@/shared/date-format";
import { idleStatus, type StatusTone } from "@/shared/idle-status";
import { loginState } from "@/shared/login";
import { START_BLOCKED_TEXTS } from "@/shared/start-blocked-text";

/** ファクトリーの知らせに出す1行。 */
export type StatusLine = {
  readonly text: string;
  /** 行が指す先。なければ文だけ。 */
  readonly link: { readonly to: "/settings/agent" } | null;
  readonly tone: StatusTone;
};

const TO_AGENT_SETTINGS = { to: "/settings/agent" } as const;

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
      link: TO_AGENT_SETTINGS,
      tone: "action",
    };
  }
  if (login === "expired") {
    return {
      text: START_BLOCKED_TEXTS.login_expired,
      link: TO_AGENT_SETTINGS,
      tone: "action",
    };
  }
  const idle = idleStatus(factory, now);
  if (idle !== null) return { ...idle, link: null };
  if (login === "expiring" && factory.login.expiresAt !== null) {
    const date = formatDate(new Date(factory.login.expiresAt), now);
    return {
      text: `claude のログインの期限が ${date} に切れます`,
      link: TO_AGENT_SETTINGS,
      tone: "notice",
    };
  }
  return null;
}
