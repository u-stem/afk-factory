import type { GateDocument } from "@/server/domain/gate-document";
import { isRevision } from "@/server/domain/run";

/**
 * 実行の種類。実行が、何のために足されたかを答える。
 *
 * 種類は、実行の行の2つの参照(`originRunId` と `continuesRunId`)と、文書のやり直しの記録の有無で決まる。
 * 行には種類の欄がないので、`deriveRunKind` が1回だけ決め、呼ぶ側は、この値を読む。参照を読んで、種類を決め直さない。
 * 種類が増えると、種類で分ける `switch` の型が通らなくなり、見直す場所がすべて分かる。
 *
 * 次の2つは、種類ではない。
 * - 何回目の実行か: 準備からやり直した実行(`attempt` が2以上)は、新しく着手した実行と同じ形で、分かれる処理もない
 * - 衝突の解消の実行か: 修正の実行の一種だが、準備を終えてから分かる(`conflictHeadSha`)ので、先には決められない
 */
export type RunKind =
  /** 新しく着手した実行。PR を作る。準備からやり直した実行も、この種類である。 */
  | { readonly kind: "new" }
  /** 確認待ちの PR を直す実行。 */
  | {
      readonly kind: "revision";
      /** PR を作った実行の ID。 */
      readonly originRunId: string;
    }
  /** 入力待ちの止まりから続けた実行。 */
  | {
      readonly kind: "continuation";
      /** 作業のフォルダを持つ、連なりの最初の実行の ID。 */
      readonly continuesRunId: string;
    }
  /** 要件か設計のやり直しで足した実行。作業のフォルダは、連なりの最初の実行のものを使う。 */
  | {
      readonly kind: "gate_redo";
      /** 作業のフォルダを持つ、連なりの最初の実行の ID。 */
      readonly continuesRunId: string;
      /** やり直す文書。 */
      readonly document: GateDocument;
    };

/**
 * 実行の行と、文書のやり直しの記録から、実行の種類を決める。
 *
 * 修正の実行は、PR を作った実行を指す(`originRunId`)。続きの実行が作った PR への修正の実行は、`continuesRunId` を写して持つが、修正の実行である。
 * 続きの実行と、文書のやり直しの実行は、行では同じ形(`continuesRunId` だけを持つ)で、やり直しの記録の有無で分かれる。
 *
 * @param run 実行の、PR を作った実行への参照と、作業のフォルダを持つ実行への参照。
 * @param redoneDocument 実行が、やり直しで足された実行なら、やり直す文書。記録がなければ undefined。
 * @returns 実行の種類。修正の実行は PR を作った実行の ID を、続きの実行と文書のやり直しの実行は作業のフォルダを持つ実行の ID を持つ。
 */
export function deriveRunKind(
  run: {
    readonly originRunId: string | null;
    readonly continuesRunId: string | null;
  },
  redoneDocument: GateDocument | undefined,
): RunKind {
  if (isRevision(run)) {
    return { kind: "revision", originRunId: run.originRunId };
  }
  if (run.continuesRunId === null) return { kind: "new" };
  if (redoneDocument === undefined) {
    return { kind: "continuation", continuesRunId: run.continuesRunId };
  }
  return {
    kind: "gate_redo",
    continuesRunId: run.continuesRunId,
    document: redoneDocument,
  };
}
