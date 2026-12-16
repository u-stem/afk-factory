import { z } from "zod";

import { isLaunchKey } from "@/server/domain/agent-telemetry";
import { isLaunchLabel, type LaunchLabel } from "@/server/domain/work-log";

/** 起動の印の行の `type`。claude が出す行の種類と重ならない名前にする。 */
export const LAUNCH_MARKER_TYPE = "afk_factory_launch";

// 印の行の形。余分な項目を持つ行は、印として読まない。
// 項目の名前は `phase` のままにする。書き済みの出力(`agent.jsonl`)を、今も同じ形で読むため。
// 中身は、実行の段階か、答えを書く起動の名前(`REPLYING_LAUNCH`)である。
// ここでは文字列として受け、知っている名前かは `parseLaunchMarker` が決める。
// `key` は、モデルの呼び出しの記録と結ぶ起動の鍵である。古い行は持たない。
// どんな値でも受け、鍵の形かは `parseLaunchMarker` が決める。形が違っても、印は捨てない。
const launchMarkerSchema = z.strictObject({
  type: z.literal(LAUNCH_MARKER_TYPE),
  phase: z.string(),
  at: z.string(),
  key: z.unknown().optional(),
});

/**
 * 起動の印の行を作る。
 *
 * ファクトリーが、エージェントを起動するたびに、エージェントの出力(`agent.jsonl`)へ、その起動の最初の行として書く。
 * 作業ログは、この行で起動を区切り、起動の名前を付ける。
 * エージェントの行ではないので、行の読み手(`parseStreamLine`、`parseToolActivity`)には渡さない。
 * 信頼できる訳は、`docs/factory/pipeline.md` の「実行ごとに残るもの」にある。
 *
 * @param label 起動の名前。実行の段階か、答えを書く起動の名前。
 * @param at 起動した時刻。
 * @param key 起動の鍵。モデルの呼び出しの記録と結ぶ。記録を受けない起動は null で、項目を書かない。
 * @returns 改行を含まない1行。
 */
export function launchMarkerLine(
  label: LaunchLabel,
  at: Date,
  key: string | null,
): string {
  return JSON.stringify({
    type: LAUNCH_MARKER_TYPE,
    phase: label,
    at: at.toISOString(),
    ...(key === null ? {} : { key }),
  });
}

/** 起動の印の行から読んだ値。`label` は、知っている名前でなければ null。`key` は、鍵の形でなければ null。 */
export type LaunchMarker = {
  readonly label: LaunchLabel | null;
  readonly at: string;
  readonly key: string | null;
};

/**
 * JSON として読んだ1行が、起動の印か調べる。
 *
 * 形が合うものだけを印として読む。`type`、`phase`、`at` と、あれば `key` だけを持つものである。
 * 知らない名前は、画面に出さず、名前なし(null)として読む。鍵も、形が違えば、鍵なし(null)として読む。
 *
 * @param value 1行を JSON として読んだ値。
 * @returns 印なら、その値。印でなければ null。
 */
export function parseLaunchMarker(value: unknown): LaunchMarker | null {
  const parsed = launchMarkerSchema.safeParse(value);
  if (!parsed.success) return null;
  const { phase, at, key } = parsed.data;
  return {
    label: isLaunchLabel(phase) ? phase : null,
    at,
    key: typeof key === "string" && isLaunchKey(key) ? key : null,
  };
}
