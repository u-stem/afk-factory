import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import { byDocument, type GateDocument } from "@/server/domain/gate-document";

/**
 * 実行の文書(要件か設計)を読む。
 *
 * 要件と設計は、型の違う別の表に持つ。承認に要る指紋と、承認した指紋だけを使う呼び出しは、この関数で、文書の名前から読む。
 *
 * @param deps 要件と設計の保存先。
 * @param document 文書の名前。
 * @param runId 実行の ID。
 * @returns 文書の指紋と、承認の指紋(`RunDesign` と `RunRequirements` の一部)。なければ undefined。
 */
export function findDocument(
  deps: {
    readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
    readonly runRequirements: Pick<RunRequirementsRepository, "findByRun">;
  },
  document: GateDocument,
  runId: string,
):
  | {
      readonly digest: string;
      readonly approvedAt: Date | null;
      readonly approvedDigest: string | null;
    }
  | undefined {
  return byDocument(document, {
    requirements: () => deps.runRequirements.findByRun(runId),
    design: () => deps.runDesigns.findByRun(runId),
  });
}

/**
 * 文書のやり直しの保存先を、文書の名前から選ぶ。
 *
 * @param deps 要件と設計のやり直しの保存先。
 * @param document 文書の名前。
 */
export function redosOf<R extends Partial<GateRedoRepository>>(
  deps: { readonly designRedos: R; readonly requirementsRedos: R },
  document: GateDocument,
): R {
  return byDocument(document, {
    requirements: () => deps.requirementsRedos,
    design: () => deps.designRedos,
  });
}
