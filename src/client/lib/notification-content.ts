import { productSettingsPath } from "@/client/lib/product-settings-path";
import { type AttentionEntry, attentionText } from "@/shared/attention-text";

/** ブラウザの通知に出す内容。通知は、題に、してほしいことか起きたことを、本文に、何が止まっているかを出す。 */
export type NotificationContent = {
  /** 何が起きたか、何をしてほしいかの文。 */
  readonly title: string;
  /** 何が止まっているか、どの項目かなど、題に添えるもの。 */
  readonly body: string;
  /** 同じ条件の通知を、重ねずに置き換えるための名前。`attention` の `key` と同じ。 */
  readonly tag: string;
  /** 通知を押したときに開く、このアプリの中のパス。 */
  readonly url: string;
};

/**
 * 通知を入れたことを知らせる通知の `tag`。人の出番(`attention`)の `key` ではない。
 * 人の出番の出し入れ(`syncNotifications`)は、この通知を閉じない。
 */
export const ENABLED_TAG = "enabled";

// 作業項目の実行のタブ。ワークフローの変更の承認も、失敗の理由も、ここにある。
function itemRunsPath(workItemId: string): string {
  return `/items/${encodeURIComponent(workItemId)}/runs`;
}

/**
 * 人の出番から、ブラウザの通知に出す内容を決める。
 *
 * 題と本文は、`afkctl status` と同じ文である(`attentionText`)。
 * 行き先は、claude のログインの問題なら設定の「エージェント」のページ、項目の問題なら項目の実行のタブ、ほかはホーム。
 * CI の設定を確かめる通知は、項目のプロダクトが分かれば、その設定の画面へ行く。判断はそこのリポジトリの行でするため。
 * 設定の案の通知は、リポジトリの行を指して、そのプロダクトの設定の画面へ行く。着いたら、その行がフォーカスを受ける。
 *
 * @param entry 人の出番の1件。
 * @returns 通知の文、添える内容、`tag`、行き先。
 */
export function notificationContent(
  entry: AttentionEntry,
): NotificationContent {
  return { ...attentionText(entry), tag: entry.key, url: urlOf(entry) };
}

// 通知を押したときに開く、このアプリの中のパス。
function urlOf(entry: AttentionEntry): string {
  switch (entry.kind) {
    case "start_blocked":
      return entry.reason === "not_logged_in" ||
        entry.reason === "login_expired"
        ? "/settings/agent"
        : "/";
    case "review_backlog":
      return "/";
    case "decision_needed":
      return entry.reason === "ci_exposure" && entry.productId !== null
        ? `/products/${encodeURIComponent(entry.productId)}/settings`
        : itemRunsPath(entry.workItemId);
    case "draft_awaiting_approval":
    case "draft_failed":
      return productSettingsPath(entry.productId, entry.repository);
    case "repeated_failure":
      return itemRunsPath(entry.workItemId);
  }
}

/**
 * 通知を入れた直後に出す、確かめの通知の内容。
 *
 * macOS の設定で Chrome の通知が止められていても、ページからは分からない。入れた直後に1つ出して、届くかを、利用者に見てもらう。
 * 人の出番ではないので、`attention` にも、知らせ済みの印にも入れない。
 *
 * @param path 今開いているパス。通知を押すと、ここへ戻る。
 * @returns 通知の内容。
 */
export function enabledNotificationContent(path: string): NotificationContent {
  return {
    title: "通知を有効にしました",
    body: "人の出番が来たら、ここに知らせます",
    tag: ENABLED_TAG,
    url: path,
  };
}
