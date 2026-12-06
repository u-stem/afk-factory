import type {
  ItemActionFailure,
  PauseReason,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { isCiPauseReason } from "@/client/features/work-items/lib/ci-pause";
import type { QuotedMessage } from "@/client/lib/quoted-message";

/** 詳細の画面の上の帯と ⌘K に置く、状態を変える操作。 */
export type ItemAction =
  "hold" | "release" | "pause" | "resume" | "cancel" | "retry";

/** 操作の名前。ボタンと ⌘K に同じ名前を出す。 */
export const ITEM_ACTION_LABELS = {
  hold: "保留",
  release: "保留を解く",
  pause: "一時停止",
  resume: "再開",
  cancel: "中止",
  retry: "やり直す",
} as const satisfies Record<ItemAction, string>;

/** ⌘K で操作を探す語。 */
export const ITEM_ACTION_KEYWORDS = {
  hold: ["保留", "hold"],
  release: ["保留を解く", "release"],
  pause: ["一時停止", "pause"],
  resume: ["再開", "resume"],
  cancel: ["中止", "cancel"],
  retry: ["やり直す", "retry"],
} as const satisfies Record<ItemAction, readonly string[]>;

// 今の状態ではできなかったとき(項目がないときを含む)の文。読み直して今の状態を出してから知らせる。
const CONFLICT_MESSAGES = {
  hold: "この項目は今、保留にできません。",
  release: "この項目は今、保留を解けません。",
  pause: "この項目は今、一時停止できません。",
  resume: "この項目は今、再開できません。",
  cancel: "この項目は今、中止できません。",
  retry: "この項目は今、やり直せません。",
} as const satisfies Record<ItemAction, string>;

// 通信やサーバーの失敗の文。もう一度押せば通りうるので、読み直さない。
const TRY_AGAIN_MESSAGES = {
  hold: "保留にできませんでした。もう一度お試しください。",
  release: "保留を解けませんでした。もう一度お試しください。",
  pause: "一時停止できませんでした。もう一度お試しください。",
  resume: "再開できませんでした。もう一度お試しください。",
  cancel: "中止できませんでした。もう一度お試しください。",
  retry: "やり直せませんでした。もう一度お試しください。",
} as const satisfies Record<ItemAction, string>;

/**
 * 一時停止の項目で、「再開」を隠すかを決める。
 *
 * 「再開」を押して、再開を待っているときは、もう一度押せないよう隠す。
 * CI の確かめで止めた一時停止(`ci_files_changed`、`ci_exposure`)も隠す。
 * `ci_files_changed` は、承認せずに再開しても、また止まるだけであるため。承認するのは、実行のタブの「承認して進める」である。
 * `ci_exposure` は、CI の印が外れたら、ファクトリーが再開を試すため。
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
    (run.resumeRequested || isCiPauseReason(run.pauseReason))
  );
}

/**
 * 今の状態でできる操作を、帯に並べる順に返す。
 *
 * 待機中は保留、保留は保留を解く、進行中は一時停止と中止、一時停止は再開と中止、失敗はやり直すと中止、中止はやり直す。
 * 失敗の中止は、消さずに未完了の一覧から外すため。
 * 「再開」を隠す一時停止(`hidesResume`)は、中止だけにする。
 * 確認待ちは、PR を閉じたときだけ中止になるので、操作を置かない。
 *
 * @param status 作業項目の状態。
 * @param resumeHidden 「再開」を隠すか(`hidesResume`)。
 * @returns 操作。並べる順。
 */
export function itemActionsOf(
  status: WorkItemStatus,
  resumeHidden: boolean,
): readonly ItemAction[] {
  switch (status) {
    case "running":
      return ["pause", "cancel"];
    case "paused":
      return resumeHidden ? ["cancel"] : ["resume", "cancel"];
    case "failed":
      return ["retry", "cancel"];
    case "canceled":
      return ["retry"];
    case "todo":
      return ["hold"];
    case "on_hold":
      return ["release"];
    case "in_review":
    case "done":
      return [];
  }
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
  /** 右端に「中止」を置くか。 */
  readonly cancel: boolean;
};

/**
 * 操作の並びを、組の形に分ける。
 *
 * 「中止」は、置くときはいつも右端にある(`itemActionsOf`)。
 * 進行中、一時停止、失敗の間で状態が替わっても、「中止」は同じ場所にあるので、組を作り直さずに残す。
 * 「中止」が出入りするときは、ほかの操作の場所も変わるので、組ごと入れ替える。
 *
 * @param actions 操作。並べる順。
 * @returns 組の形。
 */
export function actionLayoutOf(actions: readonly ItemAction[]): ActionLayout {
  const cancel = actions.includes("cancel");
  const lead = actions.filter((action) => action !== "cancel");
  return { key: cancel ? "cancel" : lead.join(" "), lead, cancel };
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
 * 操作に失敗したときの扱いを決める。
 *
 * 項目がないときと、今の状態ではできないときは、もう一度押しても同じ理由で断られる。
 * そのため、読み直して今の状態を出してから知らせる。
 *
 * @param action 操作。
 * @param reason 失敗の理由。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function itemActionFailureOf(
  action: ItemAction,
  reason: ItemActionFailure,
): { readonly reload: boolean; readonly message: string } {
  return reason === "not_found" || reason === "conflict"
    ? { reload: true, message: CONFLICT_MESSAGES[action] }
    : { reload: false, message: TRY_AGAIN_MESSAGES[action] };
}

/**
 * 中止したときのトーストの文(`「<タイトル>」を中止しました`)。
 *
 * タイトルと後ろの文を分けて返す。長いタイトルでも、トーストがタイトルだけを切り、「中止しました」を残せるようにするため。
 *
 * @param title 中止した項目のタイトル。
 * @returns 括弧に入れるタイトルと、括弧の後ろの文。
 */
export function canceledMessage(title: string): QuotedMessage {
  return { quoted: title, after: "を中止しました" };
}

/**
 * 中止を元に戻すのに失敗したときの扱いを決める。
 *
 * 項目がないときと、もう戻せないとき(片付けた後、別のタブで状態が変わったなど)は、何度試しても戻らないので、トーストからやり直させない。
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
        message: "この項目は見つかりません。",
      };
    case "conflict":
      return {
        reload: true,
        retry: false,
        message: "この項目は、もう元に戻せません。",
      };
    case "network":
    case "server":
      return {
        reload: false,
        retry: true,
        message: "元に戻せませんでした。もう一度お試しください。",
      };
  }
}
