import type { PauseReason } from "@/client/features/work-items/api/work-items-api";

/** CI の確かめで止めた一時停止の理由。サーバーの `isCiPause` と同じ2つ。 */
export type CiPauseReason = Extract<
  PauseReason,
  "ci_files_changed" | "ci_exposure"
>;

/**
 * 一時停止の理由が、CI の確かめで止めたもの(`ci_files_changed`、`ci_exposure`)か。
 *
 * どちらも、画面に「再開」を出さず、代わりに続きから進むきっかけを書く。
 *
 * @param reason 実行の一時停止の理由。一時停止でなければ null。
 */
export function isCiPauseReason(
  reason: PauseReason | null,
): reason is CiPauseReason {
  return reason === "ci_files_changed" || reason === "ci_exposure";
}

/** 画面の「再開」では進まない一時停止の理由。CI の確かめで止めたものと、設定の案の承認を待つもの。 */
export type ResumelessPauseReason = CiPauseReason | "draft_approval";

/**
 * 一時停止の理由が、「再開」を出さないものか。
 *
 * CI の確かめで止めた理由は、承認するか、印が外れるまで、再開しても同じところで止まる。
 * 設定の案の承認を待つ理由(`draft_approval`)も、承認なしで再開すると、同じ一時停止に戻るだけである。
 * どれも、「再開」の代わりに、続きから進むきっかけを書く。
 *
 * @param reason 実行の一時停止の理由。一時停止でなければ null。
 */
export function isResumelessPauseReason(
  reason: PauseReason | null,
): reason is ResumelessPauseReason {
  return isCiPauseReason(reason) || reason === "draft_approval";
}
