import type { Run } from "@/shared/api-types";
import {
  type DesignView,
  GATE_DOCUMENT_TEXTS,
  type RequirementsView,
} from "@/shared/gate-document-text";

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

/** 承認のない要件。設計の確認が、設計と一緒に承認する要件である。`runId` は、要件を書いた実行。 */
export type UnapprovedRequirements = {
  readonly runId: string;
  readonly content: RequirementsView;
};

/** 実行の設計が前提にした要件を引くのに使う、実行の項目。 */
export type RequirementsSourceFields = Pick<
  Run,
  "id" | "attempt" | "requirements" | "designRedo" | "continuesInputRequest"
>;

/**
 * 要件か設計の確認を待っている実行を決める。画面の「要件の確認」「設計の確認」の節と、`afktory show` が、同じ判断を使う。
 *
 * 一番新しい実行が、要件か設計の門で止めた一時停止(`requirements_review`、`design_review`)で、その文書を持ち、「再開」を求めていないときだけ。
 * この条件は、サーバーが承認を受け付けるための必要な条件(止めた実行、止めた理由、その文書があること)である。十分ではない。
 * サーバーは、タスクが一時停止であることも確かめる。呼ぶ側が、必要なら、タスクの状態を足して確かめる。
 * 文書がなければ、承認は断られるので、待っているとは言わない。
 * 「この要件で進める」「この設計で進める」を押して再開を求めたら、待っていない。
 * 承認せずに押した「再開」は、サーバーが断って何も書かないので、待っているままである。
 *
 * @param runs タスクの実行。新しい順。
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

/**
 * 実行の設計が前提にした要件を持つ実行を返す。
 *
 * 設計のやり直しと、入力待ちの続きの実行は、要件を書かず、同じ流れの前の実行の要件を引き継ぐので、前の実行へさかのぼる。
 * ほかの実行は、要件を自分で書く。要件がなければ、読み戻せなかったか、要件を通らないパターンなので、さかのぼらない。違う要件を見せないため。
 * さかのぼる順は、実行の回(`attempt`)で決める。渡された並びは始めた時刻の順なので、時計が戻ると、回の順と食い違うため。
 * 選ぶ要件は、サーバーがサブタスクの説明と承認に使う要件(`findLatestOfFlow`)と同じで、テストが確かめる。
 *
 * @param runs タスクの実行。並びは問わない。
 * @param runId 設計を書いた実行の ID。
 * @returns 要件を持つ実行。なければ undefined。
 */
export function requirementsRunOf<T extends RequirementsSourceFields>(
  runs: readonly T[],
  runId: string,
): T | undefined {
  const design = runs.find((run) => run.id === runId);
  if (design === undefined) return undefined;
  return runs
    .filter((run) => run.attempt <= design.attempt)
    .toSorted((a, b) => b.attempt - a.attempt)
    .find(
      (run) =>
        run.requirements !== null ||
        (run.designRedo === null && run.continuesInputRequest === null),
    );
}

/**
 * 設計の確認で、設計と一緒に承認する要件を返す。
 *
 * ファクトリーがパターンを選んだタスクは、要件の後で止まらないので、設計の確認に、承認のない要件がある。
 * 画面の「要件と設計の確認」の節と、`afktory show` と `afktory resume` の承認の案内が、同じ判断を使う。
 * 人が要件を承認した後の設計の確認では、返さない。
 *
 * @param runs タスクの実行。並びは問わない。
 * @param gate 確認を待っている実行と文書(`gateOf`)。待っていなければ undefined。
 * @returns 承認のない要件。なければ undefined。
 */
export function unapprovedRequirementsOf(
  runs: readonly RequirementsSourceFields[],
  gate: Gate<{ readonly id: string }> | undefined,
): UnapprovedRequirements | undefined {
  if (gate?.document !== "design") return undefined;
  const source = requirementsRunOf(runs, gate.run.id);
  const content = source?.requirements ?? null;
  return source === undefined || content === null || content.approvedAt !== null
    ? undefined
    : { runId: source.id, content };
}

/**
 * 承認を断られ、見せた文書が今と同じままだったときの文。要件と設計の承認と、CI のファイルの変更の push の承認で同じである。
 *
 * そのときに断られるのは、作業のフォルダがないときである。再開しても進めないので、中止してやり直すことを伝える。
 */
export const APPROVAL_WORKTREE_MISSING_MESSAGE =
  "作業のフォルダが見つからないため、承認できませんでした。中止してやり直してください。";

/**
 * 要件か設計の承認を断られた(409)後に、実行を読み直した結果から、エラーのトーストの文を決める。
 *
 * 確認を待つ実行でなくなっていれば、ほかの画面か要求が承認して、もう進んでいる(または中止された)。読み直した画面が伝えるので、文を出さない。
 * 待つ文書の指紋が、見せた指紋と違えば、見せていない文書があるので、もう一度確かめるよう伝える。
 * 一緒に承認する要件の指紋が、見せた指紋と違うときも、同じである。
 * 同じままなら、作業のフォルダがないことを伝える。
 *
 * @param shownDigest 承認した人が読んだ文書の指紋。
 * @param reread 読み直した実行。新しい順。タスクがなくなっていれば undefined。
 * @param shownRequirementsDigest 一緒に読んだ要件の指紋。読んでいなければ省く。
 * @returns エラーのトーストの文。出さないときは undefined。
 */
export function gateConflictMessage(
  shownDigest: string,
  reread: readonly (GateFields & RequirementsSourceFields)[] | undefined,
  shownRequirementsDigest?: string,
): string | undefined {
  const runs = reread ?? [];
  const gate = gateOf(runs);
  if (gate === undefined) return undefined;
  if (gate.content.digest !== shownDigest) {
    return GATE_DOCUMENT_TEXTS[gate.document].staleMessage;
  }
  return shownRequirementsDigest !== undefined &&
    unapprovedRequirementsOf(runs, gate)?.content.digest !==
      shownRequirementsDigest
    ? GATE_DOCUMENT_TEXTS.requirements.staleMessage
    : APPROVAL_WORKTREE_MISSING_MESSAGE;
}
