import type { ListScheduledChecks } from "@/server/application/list-scheduled-checks";
import type { Clock } from "@/server/application/ports/clock";
import type { ScheduledCheckProblemStore } from "@/server/application/ports/scheduled-check-problem-store";
import type { ScheduledCheckRoundStore } from "@/server/application/ports/scheduled-check-round-store";

/**
 * すぐに流せない理由。
 *
 * - `not_scheduled`: 切になっている
 * - `command_changed`: 登録のコマンドが、認めたものと違う
 * - `not_in_config`: 設定のファイルに、その名前の登録がない
 * - `config_unreadable`: 設定のファイルがないか、読めないか、形が正しくない
 * - `previous_item_open`: 前に足した作業項目が終わっていない
 */
type RequestConflict =
  | "not_scheduled"
  | "command_changed"
  | "not_in_config"
  | "config_unreadable"
  | "previous_item_open";

export type RequestScheduledCheck = (
  productId: string,
  checkId: string,
) =>
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | RequestConflict };

/**
 * 定期の確認を、予定を待たずに流すよう頼むユースケースを作る。
 *
 * 流し終わるのは待たない。GitHub への問い合わせとファイルの読み直しは、流す側が、流す直前に行う。
 * ここでは、最後に読んだファイルで、流せないと分かっている頼みだけを断る。
 * 流している最中の頼みは、その回にまとめる。
 *
 * @param deps 定期の確認の行、流した様子と見つけた問題の保存先、時刻、見張りをすぐ動かす口。
 * @returns プロダクトと流し方の ID を受け取り、頼みを受けたかを返す関数。
 */
export function createRequestScheduledCheck(deps: {
  readonly list: ListScheduledChecks;
  readonly rounds: Pick<ScheduledCheckRoundStore, "request">;
  readonly problems: Pick<ScheduledCheckProblemStore, "hasOpenItem">;
  readonly clock: Clock;
  readonly onRequested: () => void;
}): RequestScheduledCheck {
  return (productId, checkId) => {
    const row = deps
      .list(productId)
      ?.find(({ setting }) => setting?.id === checkId);
    if (row === undefined) return { ok: false, reason: "not_found" };
    if (row.setting?.enabled !== true) {
      return { ok: false, reason: "not_scheduled" };
    }
    switch (row.state) {
      case "command_changed":
      case "not_in_config":
        return { ok: false, reason: row.state };
      case "config_unreadable":
      case "config_invalid":
        return { ok: false, reason: "config_unreadable" };
      default:
        if (deps.problems.hasOpenItem(row.setting)) {
          return { ok: false, reason: "previous_item_open" };
        }
        // まだ読んでいないだけのとき(サーバーを起こし直した直後など)は、流す側が読む。
        deps.rounds.request(checkId, deps.clock.now());
        deps.onRequested();
        return { ok: true };
    }
  };
}
