import type { WorkItemStatus } from "@/shared/api-types";

/**
 * 確認待ちの項目の PR が、既定のブランチと衝突していることの題。
 * 人の出番の通知(`attentionText`)と、詳細の知らせが使う。
 */
export const PULL_REQUEST_CONFLICT_TITLE =
  "PR が既定のブランチと衝突しています";

/** 一覧の行の、PR の番号の後ろに添える文(`PR #34 · 衝突しています`)。 */
export const PULL_REQUEST_CONFLICT_ROW_TEXT = "衝突しています";

// 解消は、人が GitHub か手元で行う。修正依頼では解消できないので、文は修正依頼を勧めない。
// 理由は、docs/factory/pipeline.md の「秘密の値の走査」の「走査の動かし方」にある。
const PULL_REQUEST_CONFLICT_DETAIL =
  "このままではマージできません。GitHub か手元で衝突を解消して、PR のブランチに push してください。解消すると、次に PR を確かめたときに、この知らせが消えます。";

/** 詳細に出す、衝突の知らせ。画面と CLI が同じ文を出す。 */
export type PullRequestConflictNotice = {
  readonly title: string;
  /** 何が起きていて、どう直すかの説明。 */
  readonly detail: string;
};

/**
 * 詳細に出す、PR の衝突の知らせを決める。
 *
 * 衝突の印は、取り込みの回の終わりにしか外れない。PR の確認待ち(`in_review`)を離れた項目には、印が残っていても出さない。
 * 調査の確認待ち(`reported`)は、PR を持たないので、出さない。
 *
 * @param item 作業項目の状態と、PR が衝突しているか(詳細の応答の `pullRequestConflicting`)。
 * @returns 題と説明。PR の確認待ちでないか、衝突していなければ undefined。
 */
export function pullRequestConflictNotice(item: {
  readonly status: WorkItemStatus;
  readonly pullRequestConflicting: boolean;
}): PullRequestConflictNotice | undefined {
  if (item.status !== "in_review" || !item.pullRequestConflicting) {
    return undefined;
  }
  return {
    title: PULL_REQUEST_CONFLICT_TITLE,
    detail: PULL_REQUEST_CONFLICT_DETAIL,
  };
}
