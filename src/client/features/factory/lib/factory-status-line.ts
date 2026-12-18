import type { Factory } from "@/client/features/factory/api/factory-api";
import { attentionText } from "@/shared/attention-text";
import { formatDate } from "@/shared/date-format";
import { idleStatus, type StatusTone } from "@/shared/idle-status";
import { loginState } from "@/shared/login";
import { START_BLOCKED_TEXTS } from "@/shared/start-blocked-text";

/**
 * ファクトリーの知らせが指す先。
 *
 * - `agent_settings`: 設定の「エージェント」のページ。ログインの問題が指す
 * - `item_runs`: 作業項目の詳細の「状況」のタブ。失敗の繰り返しが、新しい失敗の項目を指す。
 *   `label` は、リンクの名前。2回とも止まりなら「止まりを開く」、そうでなければ「失敗を開く」
 */
export type StatusLink =
  | { readonly kind: "agent_settings" }
  | {
      readonly kind: "item_runs";
      readonly workItemId: string;
      readonly label: string;
    };

/** ファクトリーの知らせに出す1行。 */
export type StatusLine = {
  readonly text: string;
  /** 行が指す先。なければ文だけ。 */
  readonly link: StatusLink | null;
  readonly tone: StatusTone;
};

const TO_AGENT_SETTINGS = { kind: "agent_settings" } as const;

/** 読み直しに失敗して、前に読めた内容を出しているときの文。 */
const STALE_DATA_TEXT =
  "最新の内容を読めません。前に読めた内容を出しています。";

/** 更新の準備のために、新しい作業の開始を止めているときの文。 */
const HOLD_TEXT = "更新の準備のため、新しい作業の開始を止めています";

/**
 * ファクトリーの知らせに出す1行を決める。1つだけ出し、ログインの問題を一番先に出す。
 *
 * 優先の順: ログインなし、ログインの期限切れ、新しい作業の開始を止めていること、着手しない理由(自動進行が入っているときだけ)、失敗の繰り返し、ログインの期限が近い。
 * 新しい作業の開始を止めていること(`hold`)は、人の手が要るログインの問題の次に置く。
 * 止めているのは、更新する人が、短い間だけ決めたことで、期限が来れば解ける。ログインの問題は、止めている間も人を待っているので、先に出す。
 * 止めている間は、ほかの着手しない理由を確かめない(`startNext`)ので、理由より先に置く。自動進行が切れていても、人が頼んだ作業まで止めるので、出す。
 * 人の出番(`attention`)のうち、画面に置き場のないものだけを足す。
 * 着手を止める理由と PR の確認待ちの上限は、着手しない理由が、ワークフローの変更の承認待ちは、一覧の行と詳細の知らせの帯が出すため。
 * 失敗の繰り返しは、いま起きていることなので、着手しない理由の次に置く。
 * 進行中の項目は出さない。自動進行を止めても進行中の項目は最後まで進み、進んでいることは一覧の進行中の区切りで見えるため。
 *
 * 読み直しに失敗して、前に読めた内容を出しているとき(`stale`)は、ほかの行より先に、その文だけを出す。
 * 出している状態が古く、ほかの行も、今の状態とは限らないため。指す先はない。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param now 今の時刻。ログインの期限の判断と、解除の時刻の書き方(今日か)に使う。
 * @param stale 出している画面が、読み直しに失敗して、前に読めた内容のままか。
 * @returns 出す行。伝えることがなければ null。
 */
export function factoryStatusLine(
  factory: Factory | null,
  now: Date,
  stale = false,
): StatusLine | null {
  if (stale) return { text: STALE_DATA_TEXT, link: null, tone: "notice" };
  if (factory === null) return null;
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
  if (factory.hold !== null) {
    return { text: HOLD_TEXT, link: null, tone: "waiting" };
  }
  const idle = idleStatus(factory, now);
  if (idle !== null) return { ...idle, link: null };
  const repeated = factory.attention.find(
    (entry) => entry.kind === "repeated_failure",
  );
  if (repeated !== undefined) {
    return {
      text: attentionText(repeated).title,
      link: {
        kind: "item_runs",
        workItemId: repeated.workItemId,
        label: repeated.stopped ? "止まりを開く" : "失敗を開く",
      },
      tone: "notice",
    };
  }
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
