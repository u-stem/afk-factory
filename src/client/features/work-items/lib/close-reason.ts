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
