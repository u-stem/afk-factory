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
