import { isOneOf } from "@/server/domain/is-one-of";

/**
 * 要件か設計を承認した入口。承認と一緒に文書の行に残し、マージする人が、画面で承認したものかを読めるようにする。
 *
 * `screen` は Mac の画面の API、`phone` はデバイスの入口、`mcp` は MCP の入口である。
 */
export const APPROVAL_ENTRIES = ["screen", "phone", "mcp"] as const;

/** 承認した入口の名前。 */
export type ApprovalEntry = (typeof APPROVAL_ENTRIES)[number];

/**
 * 保存した値を、承認の入口として読む。
 *
 * 知らない値は、入口が分からないものとして扱う。承認そのものは、指紋で決まるので、残る。
 *
 * @param value 読み戻した列の値。
 * @returns 入口の名前。一覧になければ null。
 */
export function storedApprovalEntry(value: unknown): ApprovalEntry | null {
  return isOneOf(APPROVAL_ENTRIES, value) ? value : null;
}
