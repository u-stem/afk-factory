import { redosOf } from "@/server/application/gate-document-records";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { Run } from "@/server/application/ports/run-repository";
import { GATE_DOCUMENT_NAMES } from "@/server/domain/gate-document";
import { deriveRunKind, type RunKind } from "@/server/domain/run-kind";

/**
 * 実行の種類を、実行の行と、文書のやり直しの記録から読む(`deriveRunKind`)。
 *
 * 要件か設計のやり直しで足した実行は、行では、入力待ちから続けた実行と同じ形である。やり直しの記録を引いて分ける。
 * 記録の引きは、実行を流し始めるときに1回だけ行い、その結果(`RunContext.runKind`)を読む。
 *
 * @param deps 要件と設計のやり直しの保存先。
 * @param run 実行。
 */
export function readRunKind(
  deps: {
    readonly designRedos: Pick<GateRedoRepository, "findByRun">;
    readonly requirementsRedos: Pick<GateRedoRepository, "findByRun">;
  },
  run: Pick<Run, "id" | "originRunId" | "continuesRunId">,
): RunKind {
  const redone = GATE_DOCUMENT_NAMES.find(
    (document) => redosOf(deps, document).findByRun(run.id) !== undefined,
  );
  return deriveRunKind(run, redone);
}
