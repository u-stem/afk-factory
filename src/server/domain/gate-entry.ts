import { isOneOf } from "@/server/domain/is-one-of";

/**
 * 要件か設計の確認に、承認かやり直しを送った入口。承認かやり直しと一緒に行に残し、マージする人と、書き直すエージェントが、人の判断か、任せたエージェントの判断かを読めるようにする。
 *
 * `screen` は Mac の画面の API、`phone` はデバイスの入口、`mcp` は MCP の入口である。
 */
export const GATE_ENTRIES = ["screen", "phone", "mcp"] as const;

/** 入口の名前。 */
export type GateEntry = (typeof GATE_ENTRIES)[number];

/**
 * 保存した値を、入口として読む。
 *
 * 知らない値は、入口が分からないものとして扱う。承認そのものは指紋で決まり、注文は書かれたとおりに残る。
 *
 * @param value 読み戻した列の値。
 * @returns 入口の名前。一覧になければ null。
 */
export function storedGateEntry(value: unknown): GateEntry | null {
  return isOneOf(GATE_ENTRIES, value) ? value : null;
}
