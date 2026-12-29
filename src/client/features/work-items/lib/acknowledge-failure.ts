import type { ItemActionFailure } from "@/client/features/work-items/api/work-items-api";

/**
 * 確認済みにする操作に失敗したときの扱いを決める。元の Issue の変更と、マージの後の問題の、どちらの操作も使う。
 *
 * タスクがないときは、読み直して今の状態を出してから知らせる。
 * 通信かサーバーの失敗は、押し直せば通りうるので、読み直さない。
 * 今の状態ではできない(`conflict`)ことは、この操作にはない。ほかと同じ文で扱う。
 *
 * @param reason 失敗の理由。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function acknowledgeFailureOf(reason: ItemActionFailure): {
  readonly reload: boolean;
  readonly message: string;
} {
  return reason === "not_found"
    ? {
        reload: true,
        message: "確認済みにできませんでした。タスクが見つかりません。",
      }
    : {
        reload: false,
        message: "確認済みにできませんでした。もう一度試してください。",
      };
}
