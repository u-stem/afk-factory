import type { WorkItemKind, WorkItemStatus } from "@/shared/api-types";

/**
 * 確認待ちの項目の PR が、既定のブランチと衝突していることの題。
 * 人の出番の通知(`attentionText`)と、詳細の知らせが使う。
 */
export const PULL_REQUEST_CONFLICT_TITLE =
  "PR が既定のブランチと衝突しています";

/** 一覧の行の、PR の番号の後ろに添える文(`PR #34 · 衝突しています`)。 */
export const PULL_REQUEST_CONFLICT_ROW_TEXT = "衝突しています";

/** 衝突の解消を頼む操作の名前。画面のボタンの名前になる。 */
export const PULL_REQUEST_CONFLICT_ASK_LABEL = "衝突の解消を頼む";

// 初期設定の項目には、修正依頼を出せないので、衝突の解消も頼めない。解消は、人が GitHub か手元で行う。
const PULL_REQUEST_CONFLICT_MANUAL_DETAIL =
  "このままではマージできません。GitHub か手元で衝突を解消して、PR のブランチに push してください。解消すると、次に PR を確かめたときに、この知らせが消えます。";

// 頼んである間の説明。実行が始まるまでは、何も変わらない。
const PULL_REQUEST_CONFLICT_REQUESTED_DETAIL =
  "衝突の解消を頼んであります。修正の実行が始まると、既定のブランチを取り込んで解消します。";

/**
 * 衝突の解消の頼み方。
 *
 * - `available`: 頼める。説明に、頼む操作を添える
 * - `requested`: 頼んである。実行が始まるのを待っている
 * - `unavailable`: 頼めない(初期設定の項目)。人が GitHub か手元で解消する
 */
type PullRequestConflictResolution = "available" | "requested" | "unavailable";

/** 詳細に出す、衝突の知らせ。画面と CLI が同じ文を出す。 */
export type PullRequestConflictNotice = {
  readonly title: string;
  /** 何が起きていて、どうすればよいかの説明。 */
  readonly detail: string;
  readonly resolution: PullRequestConflictResolution;
};

/**
 * 並んでいる修正依頼が、衝突の解消を含むかを答える。
 *
 * @param entries 並んでいる依頼の中身。
 * @returns 衝突の解消の中身(`conflict`)があれば true。
 */
export function asksToResolveConflict(
  entries: readonly { readonly kind: string }[],
): boolean {
  return entries.some((entry) => entry.kind === "conflict");
}

/**
 * 詳細に出す、PR の衝突の知らせを決める。
 *
 * 衝突の印は、取り込みの回の終わりにしか外れない。PR の確認待ち(`in_review`)を離れた項目には、印が残っていても出さない。
 * 調査の確認待ち(`reported`)は、PR を持たないので、出さない。
 * 初期設定の項目は、衝突の解消を頼めないので、人が解消する文を出す。
 *
 * @param item 作業項目の状態と種別、PR が衝突しているか(詳細の応答の `pullRequestConflicting`)、並んでいる修正依頼。
 * @param ask 頼める項目の説明に入れる、頼む操作。「<操作>と、ファクトリーが…」と続く。画面は「「衝突の解消を頼む」を押す」、CLI はコマンドを実行する、と書く。
 * @returns 題と説明と頼み方。PR の確認待ちでないか、衝突していなければ undefined。
 */
export function pullRequestConflictNotice(
  item: {
    readonly status: WorkItemStatus;
    readonly kind: WorkItemKind;
    readonly pullRequestConflicting: boolean;
    readonly changeRequest: {
      readonly entries: readonly { readonly kind: string }[];
    } | null;
  },
  ask: string,
): PullRequestConflictNotice | undefined {
  if (item.status !== "in_review" || !item.pullRequestConflicting) {
    return undefined;
  }
  const title = PULL_REQUEST_CONFLICT_TITLE;
  if (item.kind === "setup") {
    return {
      title,
      detail: PULL_REQUEST_CONFLICT_MANUAL_DETAIL,
      resolution: "unavailable",
    };
  }
  if (
    item.changeRequest !== null &&
    asksToResolveConflict(item.changeRequest.entries)
  ) {
    return {
      title,
      detail: PULL_REQUEST_CONFLICT_REQUESTED_DETAIL,
      resolution: "requested",
    };
  }
  return {
    title,
    detail: `このままではマージできません。${ask}と、ファクトリーが既定のブランチを取り込み、衝突を解消して PR に push します。GitHub か手元で解消して push することもできます。`,
    resolution: "available",
  };
}
