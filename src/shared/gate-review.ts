import type { Run } from "@/shared/api-types";
import type { DesignView, RequirementsView } from "@/shared/gate-document-text";

/** 要件か設計の門の判断に使う、実行の項目。 */
export type GateFields = Pick<
  Run,
  "result" | "pauseReason" | "resumeRequested" | "requirements" | "design"
>;

/** 要件か設計の、文書の名前と中身。文書の名前(`document`)が、中身の型を決める。 */
export type GateContent =
  | { readonly document: "requirements"; readonly content: RequirementsView }
  | { readonly document: "design"; readonly content: DesignView };

/** 要件か設計の確認を待っている実行と、その文書。 */
export type Gate<T> = GateContent & { readonly run: T };

/**
 * 要件か設計の確認を待っている実行を決める。画面の「要件の確認」「設計の確認」の節と、`afkctl show` が、同じ判断を使う。
 *
 * 一番新しい実行が、要件か設計の門で止めた一時停止(`requirements_review`、`design_review`)で、その文書を持ち、「再開」を求めていないときだけ。
 * この条件は、サーバーが承認を受け付けるための必要な条件(止めた実行、止めた理由、その文書があること)である。十分ではない。
 * サーバーは、項目が一時停止であることも確かめる。呼ぶ側が、必要なら、項目の状態を足して確かめる。
 * 文書がなければ、承認は断られるので、待っているとは言わない。
 * 「この要件で進める」「この設計で進める」を押して再開を求めたら、待っていない。
 * 承認せずに押した「再開」は、サーバーが断って何も書かないので、待っているままである。
 *
 * @param runs 作業項目の実行。新しい順。
 * @returns 確認を待つ実行と文書。待っていなければ undefined。
 */
export function gateOf<T extends GateFields>(
  runs: readonly T[],
): Gate<T> | undefined {
  const [run] = runs;
  if (run === undefined || run.result !== "paused" || run.resumeRequested) {
    return undefined;
  }
  if (run.pauseReason === "requirements_review" && run.requirements !== null) {
    return { run, document: "requirements", content: run.requirements };
  }
  if (run.pauseReason === "design_review" && run.design !== null) {
    return { run, document: "design", content: run.design };
  }
  return undefined;
}
