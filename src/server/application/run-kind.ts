import { redoneDocumentOf } from "@/server/application/gate-document-records";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { Run } from "@/server/application/ports/run-repository";
import { deriveRunKind, type RunKind } from "@/server/domain/run-kind";

/**
 * 実行の種類を、実行の行と、文書のやり直しの記録から読む(`deriveRunKind`)。
 *
 * 要件か設計のやり直しで足した実行は、行では、入力待ちから続けた実行と同じ形である。やり直しの記録を引いて分ける。
 * 行だけで種類が決まる実行(修正の実行と、新しく着手した実行)は、記録を引かない。
 * 記録の引きは、実行を流し始めるときに1回だけ行い、その結果(`RunContext.runKind`)を読む。
 *
 * @param deps 要件と設計のやり直しの保存先。
 * @param run 実行。
 * @returns 実行の種類。修正の実行は PR を作った実行の ID を、続きの実行と文書のやり直しの実行は作業のフォルダを持つ実行の ID を持つ。
 */
export function readRunKind(
  deps: {
    readonly designRedos: Pick<GateRedoRepository, "findByRun">;
    readonly requirementsRedos: Pick<GateRedoRepository, "findByRun">;
  },
  run: Pick<Run, "id" | "originRunId" | "continuesRunId">,
): RunKind {
  if (run.originRunId !== null || run.continuesRunId === null) {
    return deriveRunKind(run, undefined);
  }
  return deriveRunKind(run, redoneDocumentOf(deps, run.id));
}
