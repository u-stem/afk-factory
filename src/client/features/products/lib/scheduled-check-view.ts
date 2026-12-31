import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { formatDateTime, formatReleaseTime } from "@/shared/date-format";
import { SCHEDULED_CHECK_OUTCOME_TEXTS } from "@/shared/scheduled-check-text";
import { workItemRef } from "@/shared/work-item-ref";

/** 区切りと文を決めるのに読む、点検の項目。 */
export type CheckFacts = Pick<
  ScheduledCheckRow,
  "state" | "setting" | "progress" | "results"
>;

type Result = Pick<ScheduledCheckRow["results"][number], "outcome" | "reason">;

// 実行できなかった理由。結果の語の後ろに、括弧で添える。
const REASON_TEXTS = {
  repository_denied: "リポジトリを利用できない",
  folder_failed: "作業のフォルダを作成できない",
  confinement_failed: "コマンドの囲いを利用できない",
  setup_failed: "setup に失敗",
  timed_out: "時間の上限を超過",
  gh_login_failed: "gh のログインを読み取れない",
  not_started: "コマンドを起動できない",
  internal_error: "内部エラー",
} as const satisfies Record<NonNullable<Result["reason"]>, string>;

function withReason(text: string, reason: Result["reason"]): string {
  return reason === null ? text : `${text}（${REASON_TEXTS[reason]}）`;
}

const COMMAND_CHANGED_TEXT =
  "コマンドが変わったので、承認するまで実行されません";

// 設定ファイルの状態ごとの、点検できない理由。
const STATE_TEXTS = {
  command_changed: COMMAND_CHANGED_TEXT,
  not_in_config: "設定ファイルにありません",
  config_invalid: "設定ファイルの形式が正しくないので、点検できません",
  config_unreadable: "設定ファイルがないか、読み取れません",
} as const;

type BlockedState = keyof typeof STATE_TEXTS;

function isBlocked(state: ScheduledCheckRow["state"]): state is BlockedState {
  return Object.hasOwn(STATE_TEXTS, state);
}

// 見張りが知らせている理由の文。ファイルは直ったが、見張りがまだ気づいていない間は、そのことを言う。
function blockText({ state, progress }: CheckFacts): string | undefined {
  const block = progress?.block ?? null;
  switch (block) {
    case null:
      return undefined;
    case "cannot_run":
      return withReason(
        "コマンドを実行できませんでした",
        progress?.last?.reason ?? null,
      );
    case "unverified":
      return "通信エラーなどで結果を確認できていません";
    case "command_changed":
    case "config_invalid":
      return state === "ready"
        ? "設定ファイルが修正されたので、まもなく点検を再開します"
        : STATE_TEXTS[block];
  }
}

/**
 * 動いているはずの点検が、点検できない理由か、結果を出せない理由の文。
 *
 * 人が無効にした点検は、実行しなくてよいので、理由があっても言わない。設定ファイルから消えたことだけは、無効にした点検でも言う。
 *
 * @param facts サーバーが返した行。
 * @returns 理由がなければ undefined。
 */
export function stopReasonText(facts: CheckFacts): string | undefined {
  const { state, setting } = facts;
  if (setting === null) return undefined;
  if (state === "not_in_config") return STATE_TEXTS.not_in_config;
  if (!setting.enabled) return undefined;
  return isBlocked(state) ? STATE_TEXTS[state] : blockText(facts);
}

/**
 * 一覧の行に出す、前回の結果。
 *
 * @param facts サーバーが返した行。
 * @returns 「問題なし」「AFK-52 を追加した」など。まだ実行していなければ undefined。
 */
export function lastResultText({
  progress,
  results,
}: CheckFacts): string | undefined {
  const last = progress?.last ?? null;
  if (last === null) return undefined;
  const item = last.outcome === "item_added" ? results[0]?.workItem : null;
  return item == null
    ? SCHEDULED_CHECK_OUTCOME_TEXTS[last.outcome]
    : `${workItemRef(item.number)} を追加した`;
}

/** 次に実行する時刻(`time`)か、今の動き(`now`)。前に「次回」と添えるのは、時刻だけである。 */
export type NextRun = {
  readonly kind: "time" | "now";
  readonly text: string;
};

const RUNNING: NextRun = { kind: "now", text: "実行中" };
const SOON: NextRun = { kind: "now", text: "まもなく実行します" };

/**
 * 次に実行する時刻か、今実行していること。
 *
 * @param facts サーバーが返した行。
 * @param now 今の時刻。
 * @returns 予定がなければ undefined。
 */
export function nextRunOf(
  { progress }: CheckFacts,
  now: Date,
): NextRun | undefined {
  if (progress === null) return undefined;
  if (progress.activity === "running") return RUNNING;
  if (progress.activity === "requested") return SOON;
  if (progress.nextDueAt === null) return undefined;
  const at = new Date(progress.nextDueAt);
  // 時刻が来ても、見張りの間隔と、ほかの点検の分だけ、始まるのを待つ。
  return at <= now ? SOON : { kind: "time", text: formatReleaseTime(at, now) };
}

/** 詳細に並べる、最近の結果1件。 */
export type CheckResultView = {
  readonly id: number;
  readonly at: string;
  readonly outcome: Result["outcome"];
  readonly text: string;
  /** 追加したタスク。追加していないか、タスクを削除していれば null。 */
  readonly workItem: { readonly id: string; readonly text: string } | null;
};

/**
 * 最近の結果を、詳細に並べる形にする。
 *
 * @param results 最近の結果。新しい順。
 * @param now 今の時刻。年を書くかを決めるのに使う。
 * @returns 渡した順の結果。
 */
export function checkResultViews(
  results: ScheduledCheckRow["results"],
  now: Date,
): readonly CheckResultView[] {
  return results.map(({ id, finishedAt, outcome, reason, workItem }) => ({
    id,
    at: formatDateTime(new Date(finishedAt), now),
    outcome,
    text: withReason(SCHEDULED_CHECK_OUTCOME_TEXTS[outcome], reason),
    workItem: workItem && {
      id: workItem.id,
      text: workItemRef(workItem.number),
    },
  }));
}

/**
 * 点検の詳細で選べる操作。
 *
 * - `run`: 次の時刻を待たずに実行する
 * - `configure`: 設定の窓を開く
 * - `disable`: 点検を無効にする
 * - `enable`: 無効にした点検を有効にする
 * - `approve`: 変わったコマンドを承認する
 * - `recheck`: 設定ファイルを読み直す
 * - `remove`: 設定ファイルから消えた点検の設定を消す
 */
export type CheckAction =
  "run" | "configure" | "disable" | "enable" | "approve" | "recheck" | "remove";

/**
 * 上の帯に置く操作を決める。先頭が、主な操作である。
 *
 * 点検できない理由があるときの操作は、理由のそばに置くので、ここには含めない(`checkNoticeOf`)。
 *
 * @param facts サーバーが返した行。
 */
export function checkActionsOf({
  state,
  setting,
}: CheckFacts): readonly CheckAction[] {
  if (state === "unset") return ["configure"];
  if (state === "ready") {
    return setting?.enabled === true
      ? ["run", "configure", "disable"]
      : ["enable", "configure"];
  }
  return state === "config_unread" && setting?.enabled === true
    ? ["disable"]
    : [];
}

/** 詳細のいちばん上に出す、点検できない理由と、そこで選べる操作。 */
export type CheckNotice = {
  readonly text: string;
  readonly actions: readonly CheckAction[];
};

/**
 * 詳細のいちばん上に出す知らせを決める。
 *
 * 無効にした点検でも、有効にする前に人が動く必要があれば出す。
 *
 * @param facts サーバーが返した行。
 * @returns 出すことがなければ undefined。
 */
export function checkNoticeOf(facts: CheckFacts): CheckNotice | undefined {
  const { state, setting } = facts;
  if (!isBlocked(state)) {
    const text = stopReasonText(facts);
    return text === undefined ? undefined : { text, actions: [] };
  }
  if (state === "not_in_config") {
    return { text: STATE_TEXTS[state], actions: ["remove"] };
  }
  const enabled = setting?.enabled === true;
  return {
    text:
      state === "command_changed" && !enabled
        ? "コマンドが変わったので、承認するまで有効にできません"
        : STATE_TEXTS[state],
    actions: [
      state === "command_changed" ? "approve" : "recheck",
      ...(enabled ? (["disable"] as const) : []),
    ],
  };
}
