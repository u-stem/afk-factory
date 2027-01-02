import { isOneOf } from "@/server/domain/is-one-of";

/**
 * 判断(承認、やり直し、結果の確認、入力待ちへの回答、PR を閉じること、レビューの投稿の依頼、残った元の Issue を閉じるか残すか、CI のファイルを変える push の承認)を送った入口。判断と一緒に行に残し、マージする人と、注文や補足を受けるエージェントが、人の判断か、任せたエージェントの判断かを読めるようにする。
 *
 * `screen` は Mac の画面の API、`phone` はデバイスの入口、`mcp` は MCP の入口である。
 */
export const DECISION_ENTRIES = ["screen", "phone", "mcp"] as const;

/** 入口の名前。 */
export type DecisionEntry = (typeof DECISION_ENTRIES)[number];

/**
 * 保存した値を、入口として読む。
 *
 * 知らない値は、入口が分からないものとして扱う。判断そのものは、入口によらず決まる。
 *
 * @param value 読み戻した列の値。
 * @returns 入口の名前。一覧になければ null。
 */
export function storedDecisionEntry(value: unknown): DecisionEntry | null {
  return isOneOf(DECISION_ENTRIES, value) ? value : null;
}
