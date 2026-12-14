import {
  FLOW_PATTERNS,
  type FlowPattern,
  STAGE_PARTS,
} from "@/server/domain/flow-pattern";
import type { RunPhase } from "@/server/domain/run";

/**
 * パターンの工程の部品が宣言する、実行の段階の並び。実行が書く段階の並びと突き合わせる。
 *
 * 続く同じ段階は1つにまとめる。部品が宣言していても、流れによっては通らない段階(直し、動かして確かめる段階)は、`skipped` で外す。
 *
 * @param pattern パターン。
 * @param skipped 通らない段階。
 */
export function declaredPhases(
  pattern: FlowPattern,
  skipped: readonly RunPhase[] = [],
): readonly RunPhase[] {
  const declared: readonly RunPhase[] = FLOW_PATTERNS[pattern].stages.flatMap(
    (part) => STAGE_PARTS[part].phases,
  );
  const walked: RunPhase[] = [];
  for (const phase of declared) {
    if (!skipped.includes(phase) && walked.at(-1) !== phase) walked.push(phase);
  }
  return walked;
}
