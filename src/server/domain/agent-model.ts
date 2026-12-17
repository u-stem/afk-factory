import { isOneOf } from "@/server/domain/is-one-of";

/**
 * エージェントの起動に渡せるモデルの別名の一覧。画面の選択肢の並びでもある。
 *
 * 閉じた一覧にする。claude は、存在しないモデルの名前を渡しても失敗せず、黙って既定のモデルで動く(2.1.348 で確かめた)。
 * 自由な文字を受けると、打ち間違いが、気づかれないまま別のモデルでの実行になるため。
 */
export const AGENT_MODEL_ALIASES = [
  "fable",
  "opus",
  "sonnet",
  "haiku",
] as const;

/** `claude --model` に渡す別名。モデルの版は、claude が別名から決める。 */
export type AgentModelAlias = (typeof AGENT_MODEL_ALIASES)[number];

/**
 * エージェントの起動に渡せる effort の一覧。弱い方から並べる。
 *
 * 閉じた一覧にする。範囲を外れた値は、claude が黙って無視するため(2.1.348 で確かめた)。
 */
export const AGENT_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** `claude --effort` に渡す値。 */
export type AgentEffort = (typeof AGENT_EFFORTS)[number];

/**
 * 値が `AgentModelAlias` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isAgentModelAlias(value: unknown): value is AgentModelAlias {
  return isOneOf(AGENT_MODEL_ALIASES, value);
}

/**
 * 値が `AgentEffort` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isAgentEffort(value: unknown): value is AgentEffort {
  return isOneOf(AGENT_EFFORTS, value);
}

/**
 * 別名が指すモデルの系統を、完全な名前の中の印で表す。
 *
 * 完全な名前は、`claude-haiku-5-5` や `claude-3-5-haiku-20241022` のように、系統の名前を `-` で挟む。
 * 別名と同じ名前の印を使うので、一覧(`AGENT_MODEL_ALIASES`)に別名を足したら、ここも足す。型がそれを求める。
 */
const FAMILY_MARKERS: Readonly<Record<AgentModelAlias, string>> = {
  fable: "fable",
  opus: "opus",
  sonnet: "sonnet",
  haiku: "haiku",
};

/**
 * 完全なモデルの名前が、別名の系統に属するかを答える。
 *
 * `-<系統>-` を含むか、`-<系統>` で終わる名前を、その系統とみなす。
 *
 * @param name 完全なモデルの名前。claude が報告したもの。
 * @param alias 渡した別名。
 */
export function isModelOfAlias(name: string, alias: AgentModelAlias): boolean {
  const marker = FAMILY_MARKERS[alias];
  return name.includes(`-${marker}-`) || name.endsWith(`-${marker}`);
}
