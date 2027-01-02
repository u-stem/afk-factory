import type { Factory } from "@/client/features/factory/api/factory-api";
import type { UpdateOutage } from "@/client/features/factory/lib/update-outage";
import {
  OUTAGE_LOST_TEXT,
  updateTagOf,
  updatingText,
} from "@/client/features/factory/lib/update-text";
import {
  attentionText,
  INTERNAL_ERROR_SURGE_TITLE,
} from "@/shared/attention-text";
import { formatDate } from "@/shared/date-format";
import { HOLD_TEXT, idleStatus, type StatusTone } from "@/shared/idle-status";
import { loginState } from "@/shared/login";
import { START_BLOCKED_TEXTS } from "@/shared/start-blocked-text";

/**
 * ファクトリーの知らせが指す先。
 *
 * - `work_settings`: 設定の「作業」のページ。ログインの問題が指す
 * - `general_settings`: 設定の「全般」のページ。更新を待っていることが指す。取り消しが、そこにある
 * - `stats_failures`: 統計の「失敗」のタブ。内部エラーの急増が、内訳を指す
 * - `item_runs`: タスクの詳細の「状況」のタブ。失敗の繰り返しが、新しい失敗のタスクを指す。
 *   `label` は、リンクの名前。2回とも止まりなら「中断した実行を開く」、そうでなければ「失敗を開く」
 */
export type StatusLink =
  | { readonly kind: "work_settings" }
  | { readonly kind: "general_settings" }
  | { readonly kind: "stats_failures" }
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

const TO_WORK_SETTINGS = { kind: "work_settings" } as const;
const TO_GENERAL_SETTINGS = { kind: "general_settings" } as const;

/** 読み直しに失敗して、前に読めた内容を出しているときの文。 */
const STALE_DATA_TEXT =
  "最新の内容を読めません。前に読めた内容を出しています。";

// 着手しない理由と、内部エラーの急増の、先に出すほうの行。
function idleOrSurgeLine(factory: Factory, now: Date): StatusLine | null {
  const idle = idleStatus(factory, now);
  const surging = factory.attention.some(
    (entry) => entry.kind === "internal_error_surge",
  );
  // PR の確認待ちの上限は、重さは `action` だが、壊れているものを直す理由ではない。
  const needsRepair =
    idle?.tone === "action" && factory.idleReason !== "review_backlog";
  if (surging && !needsRepair) {
    return {
      text: INTERNAL_ERROR_SURGE_TITLE,
      link: { kind: "stats_failures" },
      tone: "notice",
    };
  }
  return idle === null ? null : { ...idle, link: null };
}

/**
 * 内部エラーの急増を除いた、ファクトリーの状態を作る。離席中の幕の注記が使う。
 *
 * 急増では何も止まっていない。幕の注記は1つだけなので、止まっている理由と、自動進行が切れていることを、隠さないため。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @returns 急増を人の出番から除いた状態。
 */
export function withoutInternalErrorSurge(
  factory: Factory | null,
): Factory | null {
  if (factory === null) return null;
  return {
    ...factory,
    attention: factory.attention.filter(
      ({ kind }) => kind !== "internal_error_surge",
    ),
  };
}

// claude か、選んでいる codex の、ログインの問題。どちらもログインしていれば undefined。
function loginProblemOf(
  factory: Factory,
  now: Date,
): "not_logged_in" | "login_expired" | "codex_not_logged_in" | undefined {
  const claude = loginState(factory.login, now.getTime());
  if (claude === "logged_out") return "not_logged_in";
  if (claude === "expired") return "login_expired";
  return factory.codexLogin === null || factory.codexLogin.state === "logged_in"
    ? undefined
    : "codex_not_logged_in";
}

/**
 * ログインの問題を指して設定の「作業」のページへ移ったときに、フォーカスを受けるログインの行を決める。
 *
 * 知らせと同じ順で選ぶ。知らせが codex を指しているのに、期限が近いだけの claude の行が受けると、読み上げの利用者に、違う内容を先に読むため。
 *
 * @param factory ファクトリーの状態。
 * @param now 今の時刻。
 * @returns 受ける行。ログインに問題がなければ null。
 */
export function loginRowToFocus(
  factory: Factory,
  now: Date,
): "claude" | "codex" | null {
  if (loginProblemOf(factory, now) === "codex_not_logged_in") return "codex";
  return loginState(factory.login, now.getTime()) === "logged_in"
    ? null
    : "claude";
}

/**
 * ファクトリーの知らせに出す1行を決める。1つだけ出し、ログインの問題を一番先に出す。
 *
 * 優先の順: 更新でサーバーが止まっていること、ログインなし、ログインの期限切れ、更新しているとき、新しい作業の開始を止めていること、人が直す着手しない理由、内部エラーの急増、ほかの着手しない理由、失敗の繰り返し、ログインの期限が近い。
 * 着手しない理由は、自動進行が入っているときだけ出す。更新を待つ理由だけは、切れていても出す(`idleStatus`)。
 * 新しい作業の開始を止めていること(`hold`)は、人の手が要るログインの問題の次に置く。
 * 止めているのは、更新する人が、短い間だけ決めたことで、期限が来れば解ける。ログインの問題は、止めている間も人を待っているので、先に出す。
 * 止めている間は、ほかの着手しない理由を確かめない(`startNext`)ので、理由より先に置く。自動進行が切れていても、人が頼んだ作業まで止めるので、出す。
 * 人の出番(`attention`)のうち、画面に置き場のないものだけを足す。
 * 着手を止める理由と PR の確認待ちの上限は、着手しない理由が、ワークフローの変更の承認待ちは、一覧の行と詳細の知らせの帯が出すため。
 * 内部エラーの急増は、時間が経てば解ける待ち(利用の上限や通信断など)と、PR の確認待ちの上限より先に出す。待ちの間に隠れると、気づけないため。
 * 人がこの Mac で直す理由は、着手が止まっているので、急増より先に出す。その間も、急増は統計の「失敗」のタブで分かる。
 * 失敗の繰り返しは、いま起きていることなので、着手しない理由の次に置く。
 * 進行中のタスクは出さない。自動進行を止めても進行中のタスクは最後まで進み、進んでいることは一覧の進行中の区切りで見えるため。
 *
 * 読み直しに失敗して、前に読めた内容を出しているとき(`stale`)は、ほかの行より先に、その文だけを出す。
 * 出している状態が古く、ほかの行も、今の状態とは限らないため。指す先はない。
 * ただし、最後に見た状態が更新の待ちか更新中で、サーバーが答えないとき(`outage`)は、更新で止まっているので、
 * 前の内容の文に代えて、更新中の文を出す。長く戻らなければ、戻らないことを出す。
 *
 * 更新の予約を待っている間(`update` が `waiting`)は、新しい作業の開始を止めている文に、取り消しがある設定の「全般」へのリンクを足す。
 * どの画面からも、取り消しに行けるようにするため。端末の `afktory update` が止めているときは、取り消せるものがないので、リンクは足さない。
 * 更新が始まっているとき(`update` が `updating`)は、更新中の文を出す。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param now 今の時刻。ログインの期限の判断と、解除の時刻の書き方(今日か)に使う。
 * @param stale 出している画面が、読み直しに失敗して、前に読めた内容のままか。
 * @param outage サーバーが答えない間の、更新の見せ方。
 * @returns 出す行。伝えることがなければ null。
 */
export function factoryStatusLine(
  factory: Factory | null,
  now: Date,
  stale = false,
  outage: UpdateOutage = "none",
): StatusLine | null {
  if (factory !== null && outage === "lost") {
    return { text: OUTAGE_LOST_TEXT, link: null, tone: "action" };
  }
  if (factory !== null && outage === "restarting") {
    return {
      text: updatingText(updateTagOf(factory.update)),
      link: null,
      tone: "waiting",
    };
  }
  if (stale) return { text: STALE_DATA_TEXT, link: null, tone: "notice" };
  if (factory === null) return null;
  const loginProblem = loginProblemOf(factory, now);
  if (loginProblem !== undefined) {
    return {
      text: START_BLOCKED_TEXTS[loginProblem],
      link: TO_WORK_SETTINGS,
      tone: "action",
    };
  }
  if (factory.update.kind === "updating") {
    return {
      text: updatingText(factory.update.tag),
      link: null,
      tone: "waiting",
    };
  }
  if (factory.hold !== null) {
    return {
      text: HOLD_TEXT,
      link: factory.update.kind === "waiting" ? TO_GENERAL_SETTINGS : null,
      tone: "waiting",
    };
  }
  const ongoing = idleOrSurgeLine(factory, now);
  if (ongoing !== null) return ongoing;
  const repeated = factory.attention.find(
    (entry) => entry.kind === "repeated_failure",
  );
  if (repeated !== undefined) {
    return {
      text: attentionText(repeated).title,
      link: {
        kind: "item_runs",
        workItemId: repeated.workItemId,
        label: repeated.stopped ? "中断した実行を開く" : "失敗を開く",
      },
      tone: "notice",
    };
  }
  if (
    loginState(factory.login, now.getTime()) === "expiring" &&
    factory.login.expiresAt !== null
  ) {
    const date = formatDate(new Date(factory.login.expiresAt), now);
    return {
      text: `claude のログインの期限が ${date} に切れます`,
      link: TO_WORK_SETTINGS,
      tone: "notice",
    };
  }
  return null;
}
