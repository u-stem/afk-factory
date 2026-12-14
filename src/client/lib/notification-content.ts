import { tabPath } from "@/client/lib/list-tabs";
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

// 作業項目の状況のタブ。ワークフローの変更の承認も、失敗の理由も、ここにある。
function itemRunsPath(workItemId: string): string {
  return `/items/${encodeURIComponent(workItemId)}/runs`;
}

// 調査かレビューの項目の結果のタブ。人の出番は、結果を読むことである。
function itemResultPath(workItemId: string): string {
  return `/items/${encodeURIComponent(workItemId)}/result`;
}

/**
 * 人の出番から、ブラウザの通知に出す内容を決める。
 *
 * 題と本文は、`afkctl status` と同じ文である(`attentionText`)。
 * 行き先は、claude のログインの問題なら設定の「エージェント」のページ、項目の問題と元の Issue の変化とマージの後の問題なら項目の状況のタブ、調査かレビューの結果なら項目の結果のタブ、
 * PR の確認待ちの上限なら一覧の要対応のタブ、ほかはホーム。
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
      return tabPath("attention");
    case "decision_needed":
    case "input_needed":
    case "repeated_failure":
    case "change_request_failed":
    case "change_request_answered":
    case "change_request_declined":
    case "comment_intake_paused":
    case "reply_held":
    case "pull_request_conflicting":
    case "issue_changed":
    case "post_merge_problem":
      return itemRunsPath(entry.workItemId);
    case "investigation_reported":
    case "review_reported":
      return itemResultPath(entry.workItemId);
  }
}

/**
 * 通知を入れた直後に出す、試しの通知の内容。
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
    body: "人の出番が来たらここに知らせます",
    tag: ENABLED_TAG,
    url: path,
  };
}
