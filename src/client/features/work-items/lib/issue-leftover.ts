import type { DecideLeftoverIssueResult } from "@/client/features/work-items/api/work-items-api";
import { LEFTOVER_ISSUE_CONFLICT_TEXTS } from "@/shared/action-conflict-text";
import type { IssueLeftover, LeftoverIssue } from "@/shared/api-types";
import { LEFTOVER_STATE_TITLES } from "@/shared/issue-leftover-text";

/** 終了のタブに置く、元の Issue が残っている項目の区切りの名前。 */
export const LEFTOVER_SECTION_LABEL = "元の Issue の確認";

/** 終了のタブの名前に付ける点の、読み上げの文。 */
export const LEFTOVER_TAB_MARK_TEXT = "元の Issue の確認があります";

/**
 * 元の Issue が残っている項目を、一覧の範囲に絞る。順は変えない。
 *
 * @param items 残っている項目。
 * @param productId 絞るプロダクトの ID。undefined なら絞らない。
 */
export function leftoverIssuesOf(
  items: readonly LeftoverIssue[],
  productId: string | undefined,
): readonly LeftoverIssue[] {
  return productId === undefined
    ? items
    : items.filter((item) => item.productId === productId);
}

/** 詳細の、マージの後に残った元の Issue の知らせに出すもの。 */
export type LeftoverNotice = {
  readonly title: string;
  readonly detail: string;
  /** 「閉じる」を置くか。 */
  readonly offersClose: boolean;
  /** 「残す」を置くか。 */
  readonly offersKeep: boolean;
};

// 選べる状態の説明の、書き出し。
const LEADS = {
  open: "",
  unreadable: "閉じたかどうかは GitHub で確かめてください。",
  close_failed: "もう一度選べます。",
} as const satisfies Record<Exclude<IssueLeftover["state"], "closing">, string>;

const CLOSE_TEXT = "「閉じる」を選ぶとファクトリーが Issue を閉じます。";
const CLOSE_ON_GITHUB_TEXT =
  "PR と違うリポジトリの Issue なので、閉じるときは GitHub で閉じてください。";
const KEEP_TEXT = "「残す」を選ぶと Issue には触れず、もう知らせません。";

/**
 * 知らせの題と説明と、置く操作を決める。
 *
 * 閉じている途中は、どちらの操作も置かない。サーバーが断るためである。
 * PR と違うリポジトリの Issue には、「閉じる」を置かない。
 *
 * @param leftover 詳細の応答の、マージの後に残った元の Issue の知らせ。
 */
export function leftoverNoticeOf(
  leftover: Pick<IssueLeftover, "state" | "closable">,
): LeftoverNotice {
  const { state, closable } = leftover;
  const title = LEFTOVER_STATE_TITLES[state];
  if (state === "closing") {
    return {
      title,
      detail: "閉じている途中です。閉じ終えると、この知らせは消えます。",
      offersClose: false,
      offersKeep: false,
    };
  }
  return {
    title,
    detail: `${LEADS[state]}${closable ? CLOSE_TEXT : CLOSE_ON_GITHUB_TEXT}${KEEP_TEXT}`,
    offersClose: closable,
    offersKeep: true,
  };
}

/**
 * 閉じるか残すかを選ぶ操作に失敗したときの扱いを決める。
 *
 * 項目がないときと、今の状態では選べないときは、読み直して今の状態を出してから知らせる。文は、`afkctl` と同じ文である。
 * 通信かサーバーの失敗は、すぐ選び直せるので、トーストに「もう一度試す」を置く(`retry`)。
 *
 * @param failure 失敗した結果。
 * @returns 読み直すか、エラーのトーストの文、「もう一度試す」を置くか。
 */
export function leftoverDecisionFailureOf(
  failure: Exclude<DecideLeftoverIssueResult, { readonly ok: true }>,
): {
  readonly reload: boolean;
  readonly message: string;
  readonly retry: boolean;
} {
  switch (failure.reason) {
    case "conflict":
      return {
        reload: true,
        message: LEFTOVER_ISSUE_CONFLICT_TEXTS[failure.conflict],
        retry: false,
      };
    case "not_found":
      return {
        reload: true,
        message: LEFTOVER_ISSUE_CONFLICT_TEXTS.issue_not_decidable,
        retry: false,
      };
    case "network":
    case "server":
      return {
        reload: false,
        message:
          "元の Issue の扱いを送れませんでした。もう一度お試しください。",
        retry: true,
      };
  }
}
