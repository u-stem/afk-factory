import type { ItemPreparation } from "@/shared/api-types";

// リポジトリの準備の、状態ごとの文。プロダクトの設定の画面の行と、作業項目の側の文が同じものを使う。
// 状態ごとの文の置き場を、1か所にするため。行の形は docs/ui/products.md の「リポジトリの準備」にある。

/** 承認待ちの文。設定の画面では、承認待ちの帯の見出しにする。 */
export const PREPARATION_TITLE = "設定の案を確かめてください";

/** 案を作っている間の文。 */
export const PREPARATION_DRAFTING_TEXT = "設定の案を作っています";

/** 案作りの順番を待っている間の文。 */
export const PREPARATION_QUEUED_TEXT = "設定の案を作る順番を待っています";

/** 案をやめた後の文。 */
export const PREPARATION_DISMISSED_TEXT = "設定の案をやめました";

/** 案を作れなかった後の文。 */
export const PREPARATION_FAILED_TEXT = "設定の案を作れませんでした";

/** 案の確かめの順番を待っている間の文。 */
export const PREPARATION_VERIFY_QUEUED_TEXT =
  "設定の案を確かめる順番を待っています";

/** 承認した設定のコマンドを流して確かめている間の文。 */
export const PREPARATION_VERIFYING_TEXT = "設定のコマンドを流しています";

/** 済みの後に、設定のファイルがないと分かったときの文。 */
export const PREPARATION_CONFIG_MISSING_TEXT = "設定のファイルがありません";

/**
 * PR の確認を待っている間の文。`link` を PR へのリンクにする。
 *
 * リンクは「PR #12」の全体にする。作業項目の一覧の行と実行のタブの「PR #12」のリンクと揃えるため。
 *
 * @param prNumber PR の番号。
 * @returns リンクの前の文、リンクの文、リンクの後の文。
 */
export function preparationReviewText(prNumber: number): {
  readonly before: string;
  readonly link: string;
  readonly after: string;
} {
  return {
    before: "設定の ",
    link: `PR #${prNumber}`,
    after: " の確認を待っています",
  };
}

/**
 * 設定の PR がマージされた後の文。`link` を PR へのリンクにする。
 *
 * 設定の画面の行だけが使う。済みになったリポジトリには、着手できない作業項目がないので、作業項目の側は言わない。
 * リンクは、確認を待つ間の文と同じく、「PR #12」の全体にする。
 *
 * @param prNumber PR の番号。
 * @returns リンクの前の文、リンクの文、リンクの後の文。
 */
export function preparationDoneText(prNumber: number): {
  readonly before: string;
  readonly link: string;
  readonly after: string;
} {
  return {
    before: "設定の ",
    link: `PR #${prNumber}`,
    after: " がマージされました",
  };
}

/**
 * 作業項目に添える、リポジトリの準備の状況の文。設定のファイルがなくて着手できない項目に、その理由として出す。
 *
 * 設定の画面の、リポジトリの行と同じ文である。項目とリポジトリの行が、同じ状態を違う言葉で言わないため。
 *
 * @param preparation リポジトリの準備の状況。
 */
export function itemPreparationText(preparation: ItemPreparation): string {
  switch (preparation.kind) {
    case "drafting":
      return preparation.queued
        ? PREPARATION_QUEUED_TEXT
        : PREPARATION_DRAFTING_TEXT;
    case "verify_queued":
      return PREPARATION_VERIFY_QUEUED_TEXT;
    case "verifying":
      return PREPARATION_VERIFYING_TEXT;
    case "in_review": {
      const { before, link, after } = preparationReviewText(
        preparation.prNumber,
      );
      return `${before}${link}${after}`;
    }
    case "dismissed":
      return PREPARATION_DISMISSED_TEXT;
    case "failed":
      return PREPARATION_FAILED_TEXT;
    case "config_missing":
      return PREPARATION_CONFIG_MISSING_TEXT;
  }
}
