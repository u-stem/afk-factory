import type { CloseReason } from "@/client/features/work-items/api/work-items-api";
import { CLOSE_REASONS } from "@/shared/close-reason-text";

/**
 * 選択肢の値を、PR を閉じた理由にする。
 *
 * @param value 選択肢の値。
 * @returns 理由。知らない値なら undefined。
 */
export function toCloseReason(value: string): CloseReason | undefined {
  return CLOSE_REASONS.find((reason) => reason === value);
}

/**
 * 理由を選び直してから、サーバーへ送るまでの待ち時間(ミリ秒)。
 *
 * 矢印キーで渡り歩く間の理由を、送らないための間である。
 * キーを押しっぱなしにしたときの繰り返しの間隔(約 30ms)より長く、
 * 1つずつ押すときの間(おおよそ 150 から 300ms)を超える。
 * 長すぎると、タブを閉じたときに、選んだ理由を失う窓が広がる。
 */
export const CLOSE_REASON_SETTLE_MS = 500;
