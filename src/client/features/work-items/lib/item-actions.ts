import type {
  ConfirmResult,
  ItemActionFailure,
  PauseReason,
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import type { QuotedMessage } from "@/client/lib/quoted-message";
import {
  CONFIRM_CONFLICT_TEXTS,
  conflictText,
  SPLIT_NOT_RETRYABLE_TEXTS,
} from "@/shared/action-conflict-text";
import { isDecisionPauseReason } from "@/shared/run-failure-text";

/**
 * 詳細の画面の上の帯と ⌘K に置く操作。
 *
 * `requestChanges` は、修正依頼のダイアログを開く。`closeAndRetry` は、PR を閉じてやり直す確認のダイアログを開く。
 * `closeAndCancel` は、PR を閉じて中止にする確認のダイアログを開く。確認待ちの「中止」である。
 * ほかは、押すと状態を変える API を呼ぶ(`CallAction`)。
 * `withdraw` は、並んでいる修正依頼を取り消す。
 * `confirm` は、確認待ちの調査を完了にする。
 */
export type ItemAction =
  | "hold"
  | "release"
  | "pause"
  | "resume"
  | "cancel"
  | "retry"
  | "requestChanges"
  | "closeAndRetry"
  | "closeAndCancel"
  | "withdraw"
  | "confirm";

/**
 * 押すと、タスクの ID だけで API を呼ぶ操作。
 * ダイアログを開く操作(`requestChanges`、`closeAndRetry`、`closeAndCancel`)と、見た結果の実行の ID を送る `confirm` を除く。
 */
export type CallAction = Exclude<
  ItemAction,
  "requestChanges" | "closeAndRetry" | "closeAndCancel" | "confirm"
>;

/** 操作の名前。ボタンと ⌘K に同じ名前を出す。 */
export const ITEM_ACTION_LABELS = {
  hold: "保留",
  release: "保留を解く",
  pause: "一時停止",
  resume: "再開",
  cancel: "中止",
  retry: "やり直す",
  requestChanges: "修正依頼・質問",
  // 確認待ちでは、「やり直す」は PR を閉じる。失敗と中止の「やり直す」(`retry`)と、同じ名前で、同じ状態には並ばない。
  closeAndRetry: "やり直す",
  // 確認待ちの「中止」は、PR を閉じる。ほかの状態の「中止」(`cancel`)と、同じ名前で、同じ状態には並ばない。
  closeAndCancel: "中止",
  withdraw: "依頼の取り消し",
  confirm: "完了にする",
} as const satisfies Record<ItemAction, string>;

/** ⌘K で操作を探す語。 */
export const ITEM_ACTION_KEYWORDS = {
  hold: ["保留", "hold"],
  release: ["保留を解く", "release"],
  pause: ["一時停止", "pause"],
  resume: ["再開", "resume"],
  cancel: ["中止", "cancel"],
  retry: ["やり直す", "retry"],
  requestChanges: [
    "修正依頼",
    "修正",
    "質問",
    "change request",
    "request changes",
    "question",
  ],
  closeAndRetry: ["やり直す", "PR を閉じる", "retry", "close"],
  closeAndCancel: ["中止", "cancel", "PR を閉じる", "close"],
  withdraw: ["依頼の取り消し", "取り下げ", "withdraw"],
  confirm: ["完了にする", "完了", "確認", "調査", "confirm", "done"],
} as const satisfies Record<ItemAction, readonly string[]>;

// 通信やサーバーの失敗の文。もう一度押せば通りうるので、読み直さない。
const TRY_AGAIN_MESSAGES = {
  hold: "保留にできませんでした。もう一度試してください。",
  release: "保留を解けませんでした。もう一度試してください。",
  pause: "一時停止できませんでした。もう一度試してください。",
  resume: "再開できませんでした。もう一度試してください。",
  cancel: "中止できませんでした。もう一度試してください。",
  retry: "やり直せませんでした。もう一度試してください。",
  withdraw: "修正の依頼を取り消せませんでした。もう一度試してください。",
} as const satisfies Record<CallAction, string>;

// 調査の結果を完了にする操作の、通信やサーバーの失敗の文。
const CONFIRM_TRY_AGAIN_MESSAGE =
  "完了にできませんでした。もう一度試してください。";

/**
 * 一時停止のタスクで、「再開」を隠すかを決める。
 *
 * 「再開」を押して、再開を待っているときは、もう一度押せないよう隠す。
 * 人の判断を待つ一時停止(`ci_files_changed`、`requirements_review`、`design_review`)も隠す。
 * 承認せずに再開しても、また止まるだけであるため。承認するのは、状況のタブの「承認して進める」と「この要件で進める」「この設計で進める」である。
 *
 * @param run 今の実行の、「再開」を押したかと、一時停止の理由。実行がなければ undefined。
 */
export function hidesResume(
  run:
    | {
        readonly resumeRequested: boolean;
        readonly pauseReason: PauseReason | null;
      }
    | undefined,
): boolean {
  return (
    run !== undefined &&
    (run.resumeRequested || isDecisionPauseReason(run.pauseReason))
  );
}

/**
 * 今できる操作から、「やり直す」を外す。設計でサブタスクに分けた親(`splitParent`)のときだけ外す。
 *
 * サブタスクに分けた親は、中止にした後も、どの入口からもやり直せない(サーバーが `split_not_retryable` で断る)。
 * 押せない操作は、理由を見せて残さずに、隠す。人の判断を待つ一時停止の「再開」(`hidesResume`)と同じ見せ方である。
 * 人は、サブタスクをやり直すか、新しいタスクを足す。
 *
 * @param actions 今の状態でできる操作(`itemActionsOf`)。
 * @param splitParent タスクが、設計でサブタスクに分けた親か。
 * @returns 外した後の操作。並びは変えない。
 */
export function withoutSplitRetry(
  actions: readonly ItemAction[],
  splitParent: boolean,
): readonly ItemAction[] {
  return splitParent ? actions.filter((action) => action !== "retry") : actions;
}

/**
 * 確認待ちのタスクで、修正依頼がどうなっているか。
 *
 * - `available`: 出せる
 * - `queued`: 実行を始めていない依頼が並んでいる。内容を足せる。取り消せる
 * - `unavailable`: 出せない(初期設定のタスク)
 */
export type RequestAvailability = "available" | "queued" | "unavailable";

/**
 * タスクの修正依頼の状態を決める。確認待ちのタスクの操作を決めるのに使う(`itemActionsOf`)。
 *
 * 初期設定のタスクには、依頼を出せない。並んでいる依頼があれば、出す代わりに取り消せる。
 *
 * @param item タスクの種別と、並んでいる修正依頼(なければ null)。
 */
export function requestAvailabilityOf(item: {
  readonly kind: WorkItemKind;
  readonly changeRequest: object | null;
}): RequestAvailability {
  if (item.kind === "setup") return "unavailable";
  return item.changeRequest === null ? "available" : "queued";
}

// 確認待ちのタスクの操作。修正依頼の状態ごとに決まる。並べる順は、帯の順で、あふれた分が後ろに続く(`splitActionsForBar`)。
// 「中止」は、帯の右端に置く。修正依頼を出せるときは、帯が「修正依頼」と「中止」で埋まるので、「やり直す」は「…」のメニューへ移る。
// 初期設定のタスクは、修正依頼を受けないので、帯に「やり直す」と「中止」が並ぶ。
// 依頼が並んでいる間は、「修正依頼」で、並んでいる依頼に内容を足せる。「やり直す」と「中止」は、並んだ依頼を先に取り消してもらうので、置かない。
const IN_REVIEW_ACTIONS = {
  available: ["requestChanges", "closeAndCancel", "closeAndRetry"],
  queued: ["requestChanges", "withdraw"],
  unavailable: ["closeAndRetry", "closeAndCancel"],
} as const satisfies Record<RequestAvailability, readonly ItemAction[]>;

/**
 * 今の状態でできる操作を返す。帯に並べる順で、帯に収まらない分が後ろに続く。
 *
 * 着手待ちは保留、保留は保留を解く、進行中は一時停止と中止、一時停止は再開と中止、失敗と入力待ちはやり直すと中止、中止はやり直す。
 * 入力待ちの「続ける」は、帯に置かない。「状況」のタブのカードが受け持つ。
 * 失敗の中止は、消さずに一覧の要対応から外すため。
 * 「再開」を隠す一時停止(`hidesResume`)は、中止だけにする。
 * PR の確認待ちは、修正依頼を出せれば、修正依頼と中止と、やり直すを置く。並んでいる依頼があれば、修正依頼と依頼の取り消しだけを置く。
 * 初期設定のタスクは、やり直すと中止を置く。確認待ちの「中止」と「やり直す」は、どちらも PR を閉じる。「中止」は閉じてから中止にし、「やり直す」は閉じてから、やり直す。
 * 調査とレビューの結果の確認待ちは、完了にするを先に、やり直すを後ろに置く。完了にできる結果がないとき(`confirmable` が偽)は、やり直すだけを置く。
 * 結果の確認待ちは、中止は置かない。結果を読んで、完了にするか、やり直すかを決める状態であるため。
 * サブタスクの完了待ちは、中止だけを置く。
 * マージ後の CI 待ちは、CI が失敗したか終わらないとき(`confirmable`)だけ、完了にするを置く。中止もやり直すも置かない。変更は、もうマージされているため。待っている間は、人がすることがないので、何も置かない。
 *
 * @param status タスクの状態。
 * @param resumeHidden 「再開」を隠すか(`hidesResume`)。
 * @param request 確認待ちのタスクの、修正依頼の状態(`requestAvailabilityOf`)。
 * @param confirmable 確認待ちの調査と、マージ後の CI 待ちのタスクを、今、完了にできるか。サーバーが返す `confirmRunId` を持つかで決める。
 * @returns 操作。並べる順。
 */
export function itemActionsOf(
  status: WorkItemStatus,
  resumeHidden: boolean,
  request: RequestAvailability,
  confirmable: boolean,
): readonly ItemAction[] {
  switch (status) {
    case "running":
      return ["pause", "cancel"];
    case "paused":
      return resumeHidden ? ["cancel"] : ["resume", "cancel"];
    case "failed":
    case "awaiting_input":
      return ["retry", "cancel"];
    case "canceled":
      return ["retry"];
    case "todo":
      return ["hold"];
    case "on_hold":
      return ["release"];
    case "in_review":
      return IN_REVIEW_ACTIONS[request];
    case "reported":
      return confirmable ? ["confirm", "retry"] : ["retry"];
    case "merge_checking":
      return confirmable ? ["confirm"] : [];
    // サブタスクの完了待ちは、中止だけを置く。サブタスクが終われば、ファクトリーが完了にする。
    case "awaiting_children":
      return ["cancel"];
    case "done":
      return [];
  }
}

// 帯に並べる操作の数の上限。
const BAR_CAPACITY = 2;

/** 操作を、目立つ所に置く分と、「…」のメニューへ移す分に分けたもの。 */
type SplitActions = {
  readonly bar: readonly ItemAction[];
  readonly overflow: readonly ItemAction[];
};

/**
 * 操作の並びを、上の帯に置く分と、「…」のメニューへ移す分に分ける。
 *
 * 帯には、並びの先頭から2つまでを置く。「中止」が並びにあるときは、2つのうちの右端になる(`itemActionsOf`)。
 * 収まらない分は、並びの順のまま、メニューに置く。
 *
 * @param actions 操作。並べる順(`itemActionsOf`)。
 */
export function splitActionsForBar(
  actions: readonly ItemAction[],
): SplitActions {
  return {
    bar: actions.slice(0, BAR_CAPACITY),
    overflow: actions.slice(BAR_CAPACITY),
  };
}

// スマホで、画面の下に塗ったボタンで浮かせてよい操作。タスクを先へ進めるものだけである。
// 止める操作(中止、保留、一時停止)と、PR を閉じる操作は、親指の下で目立たせない。
const PHONE_MAIN_ACTIONS: ReadonlySet<ItemAction> = new Set([
  "confirm",
  "requestChanges",
  "resume",
  "release",
  "retry",
]);

// 進める操作があっても、浮かせない状態。
// 入力待ちで人がすることは、「状況」のタブのカードで答えることである。中止は、もう終わっている。
const NO_PHONE_MAIN: ReadonlySet<WorkItemStatus> = new Set([
  "awaiting_input",
  "canceled",
]);

/**
 * スマホの幅で、操作の並びを、下に浮かせる主な操作(1つまで)と、「…」のメニューへ移す分に分ける。
 *
 * @param status タスクの状態。
 * @param actions 操作。並べる順(`itemActionsOf`)。
 * @returns 浮かせる操作は、`bar` に入れる。
 */
export function splitActionsForPhone(
  status: WorkItemStatus,
  actions: readonly ItemAction[],
): SplitActions {
  const bar = actions
    .slice(0, 1)
    .filter(
      (action) => PHONE_MAIN_ACTIONS.has(action) && !NO_PHONE_MAIN.has(status),
    );
  return { bar, overflow: actions.slice(bar.length) };
}

/** 帯に並べる操作の組の形。 */
export type ActionLayout = {
  /**
   * 組ごと入れ替える単位の鍵。
   *
   * 「中止」を含む組どうしでは変わらない。「中止」を同じ場所に置いたまま、左の操作だけを入れ替えるため。
   */
  readonly key: string;
  /** 「中止」の左に置く操作。 */
  readonly lead: readonly ItemAction[];
  /**
   * 右端に置く「中止」。置かないときは null。
   *
   * 進行中、一時停止、失敗の「中止」(`cancel`)と、確認待ちの「中止」(`closeAndCancel`)は、見た目が同じである。
   * 組が替わっても、同じボタンのまま、押したときの操作だけが替わる。
   */
  readonly cancel: "cancel" | "closeAndCancel" | null;
};

/**
 * 帯に置く操作を、組の形に分ける。
 *
 * 「中止」は、置くときはいつも右端にある(`itemActionsOf`)。
 * 進行中、一時停止、失敗、確認待ちの間で状態が替わっても、「中止」は同じ場所にあるので、組を作り直さずに残す。
 * 「中止」が出入りするときは、ほかの操作の場所も変わるので、組ごと入れ替える。
 *
 * @param actions 帯に置く操作。並べる順(`splitActionsForBar`)。
 * @returns 組の形。
 */
export function actionLayoutOf(actions: readonly ItemAction[]): ActionLayout {
  const cancel = actions.find(isCancelAction);
  return {
    key: cancel === undefined ? actions.join(" ") : "cancel",
    lead: actions.filter((action) => !isCancelAction(action)),
    cancel: cancel ?? null,
  };
}

// 右端に置く「中止」か。
function isCancelAction(
  action: ItemAction,
): action is "cancel" | "closeAndCancel" {
  return action === "cancel" || action === "closeAndCancel";
}

/**
 * 入れ替わって現れたボタンが、ポインターで押されても受け付けない時間(ミリ秒)。
 *
 * OS のダブルクリックの間隔(多くは 500 ms まで)にそろえる。前のボタンへのダブルクリックの2回目が、同じ場所に現れたボタンを押さないようにするため。
 */
export const ACTION_ARRIVAL_GUARD_MS = 500;

/**
 * 操作のボタンが、押されたことを受け付けるかを決める。
 *
 * どのボタンも、ダブルクリックの2回目は受け付けない。
 * 入れ替わって現れたボタンは、現れてから `ACTION_ARRIVAL_GUARD_MS` の間、ポインターの押下を受け付けない。
 * どちらも、前のボタンへのダブルクリックの2回目が、同じ場所に入れ替わって現れたボタンを押さないようにするため。
 * キーボードの押下(`detail` が 0)は、いつも受け付ける。押したボタンが消えた後に、フォーカスを新しい組へ移しているため。
 *
 * @param detail クリックの `detail`。キーボードでは 0、ポインターでは続けて押した回数。
 * @param sinceArrivalMs ボタンが入れ替わって現れてから経った時間(ミリ秒)。画面を開いたときからあるボタンは Infinity。
 */
export function acceptsActionClick(
  detail: number,
  sinceArrivalMs: number,
): boolean {
  if (detail === 0) return true;
  if (detail > 1) return false;
  return sinceArrivalMs >= ACTION_ARRIVAL_GUARD_MS;
}

/**
 * 操作に失敗したときの扱いを決める。今の状態ではできなかったときの文は、`afkctl` と同じ文である(`shared/action-conflict-text`)。
 *
 * タスクがないときと、今の状態ではできないときは、もう一度押しても同じ理由で断られる。
 * サブタスクに分けた親のやり直しを断られたときは、`afkctl` と同じく、サブタスクに分けたタスクはやり直せないと言う(`SPLIT_NOT_RETRYABLE_TEXTS`)。
 * そのため、読み直して今の状態を出してから知らせる。
 *
 * @param action 操作。
 * @param reason 失敗の理由。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function itemActionFailureOf(
  action: CallAction,
  reason: ItemActionFailure,
): { readonly reload: boolean; readonly message: string } {
  if (reason === "split_not_retryable") {
    return { reload: true, message: SPLIT_NOT_RETRYABLE_TEXTS.text };
  }
  return reason === "not_found" || reason === "conflict"
    ? { reload: true, message: conflictText(action) }
    : { reload: false, message: TRY_AGAIN_MESSAGES[action] };
}

/**
 * 調査の結果を完了にする操作に失敗したときの扱いを決める。
 *
 * タスクがないときと、今の状態ではできないときは、読み直して今の状態を出してから知らせる。
 * 文は、`afkctl` と同じ文である(`shared/action-conflict-text`)。
 * タスクがないときは、「いま完了にできません」と言う。読み直した画面が、見つからないことを伝える。
 *
 * @param failure 失敗した結果。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function confirmFailureOf(
  failure: Exclude<ConfirmResult, { readonly ok: true }>,
): { readonly reload: boolean; readonly message: string } {
  switch (failure.reason) {
    case "conflict":
      return {
        reload: true,
        message: CONFIRM_CONFLICT_TEXTS[failure.conflict],
      };
    case "not_found":
      return {
        reload: true,
        message: CONFIRM_CONFLICT_TEXTS.not_confirmable,
      };
    case "network":
    case "server":
      return { reload: false, message: CONFIRM_TRY_AGAIN_MESSAGE };
  }
}

/**
 * 中止したときのトーストの文(`「<タイトル>」を中止しました`)。
 *
 * タイトルと後ろの文を分けて返す。長いタイトルでも、トーストがタイトルだけを切り、「中止しました」を残せるようにするため。
 *
 * @param title 中止したタスクのタイトル。
 * @returns 括弧に入れるタイトルと、括弧の後ろの文。
 */
export function canceledMessage(title: string): QuotedMessage {
  return { quoted: title, after: "を中止しました" };
}

/** 修正の実行を中止したときのトーストの文。元に戻す操作はないので、やめたことだけを伝える。 */
export const CANCELED_REVISION_MESSAGE = "修正を中止しました";

/**
 * 中止を元に戻すのに失敗したときの扱いを決める。
 *
 * タスクがないときと、もう戻せないとき(片付けた後、別のタブで状態が変わったなど)は、何度試しても戻らないので、トーストからやり直させない。
 *
 * @param reason 失敗の理由。
 * @returns 読み直すか、トーストからやり直せるか、エラーのトーストの文。
 */
export function uncancelFailureOf(reason: ItemActionFailure): {
  readonly reload: boolean;
  readonly retry: boolean;
  readonly message: string;
} {
  switch (reason) {
    case "not_found":
      return {
        reload: true,
        retry: false,
        message: "このタスクは見つかりません。",
      };
    // 中止を戻す操作は、サブタスクに分けたことでは断られない。型が漏れなく分けるよう、今の状態ではできないときと同じに扱う。
    case "conflict":
    case "split_not_retryable":
      return {
        reload: true,
        retry: false,
        message: conflictText("uncancel"),
      };
    case "network":
    case "server":
      return {
        reload: false,
        retry: true,
        message: "元に戻せませんでした。もう一度試してください。",
      };
  }
}
