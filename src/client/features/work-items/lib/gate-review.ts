import type { Run } from "@/client/features/work-items/api/work-items-api";
import { CI_FILES_WORKTREE_MISSING_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";
import { formatDateTime } from "@/shared/date-format";
import {
  DESIGN_SPLIT_TEXTS,
  type DesignView,
  GATE_DOCUMENT_TEXTS,
  type GateDocument,
  proposesSplit,
  type RequirementsView,
} from "@/shared/gate-document-text";
import {
  type Gate,
  type GateContent,
  type GateFields,
  gateOf,
} from "@/shared/gate-review";

/**
 * やり直しを頼む文書。開いたときに画面が見せていた、実行と文書の指紋である。
 *
 * `gate` は、人がやり直しを頼む門。設計の確認から要件をやり直すときだけ、文書(`document`)と違う。
 */
export type RedoTarget = {
  readonly document: GateDocument;
  readonly gate: GateDocument;
  readonly runId: string;
  readonly digest: string;
};

/**
 * 「要件をやり直す」「設計をやり直す」の対象を決める。門が見せている文書そのもののやり直しである。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。待っていなければ undefined。
 * @returns やり直しの対象。待っていなければ undefined。
 */
export function redoTargetOf(
  gate: Gate<{ readonly id: string }> | undefined,
): RedoTarget | undefined {
  return gate === undefined
    ? undefined
    : {
        document: gate.document,
        gate: gate.document,
        runId: gate.run.id,
        digest: gate.content.digest,
      };
}

/**
 * 設計の確認から、「要件からやり直す」の対象を決める。
 *
 * サーバーが、要件を頼める実行にだけ、承認した要件の指紋(`requirementsRedoDigestAtDesign`)を渡す。
 * 渡していなければ(上限に達したときと、要件を通らないパターン)、出さない。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。待っていなければ undefined。
 * @returns やり直しの対象。設計の確認でないときと、頼めないときは undefined。
 */
export function requirementsRedoTargetOf(
  gate:
    | Gate<{
        readonly id: string;
        readonly requirementsRedoDigestAtDesign: string | null;
      }>
    | undefined,
): RedoTarget | undefined {
  if (gate?.document !== "design") return undefined;
  const digest = gate.run.requirementsRedoDigestAtDesign;
  return digest === null
    ? undefined
    : { document: "requirements", gate: "design", runId: gate.run.id, digest };
}

/**
 * 実行が記録した、要件と設計。要件、設計の順で、記録のない文書は含めない。
 *
 * 「要件の確認」「設計の確認」の節が、この実行の文書を開いて出している間は、その文書だけを含めない。閉じた行を、節に重ねて出さないため。
 * 要件と設計の両方を書いた実行が設計の確認を待つときは、要件の行は残る。
 *
 * @param run 実行の ID と、要件と設計。
 * @param gate 節が文書を開いて出している実行と、その文書(`gateOf`)。出していなければ null か省く。
 */
export function recordedDocumentsOf(
  run: Pick<Run, "id" | "requirements" | "design">,
  gate?: { readonly runId: string; readonly document: GateDocument } | null,
): readonly GateContent[] {
  const recorded: readonly GateContent[] = [
    ...(run.requirements === null
      ? []
      : [{ document: "requirements", content: run.requirements } as const]),
    ...(run.design === null
      ? []
      : [{ document: "design", content: run.design } as const]),
  ];
  return recorded.filter(
    ({ document }) => gate?.runId !== run.id || gate.document !== document,
  );
}

/**
 * 実行の設計が前提にした要件の、受け入れ条件の本文。分ける案の子が受け持つ条件の番号を、本文に直すのに使う。
 *
 * 設計のやり直しと、入力待ちの続きの実行は、要件を書かず、同じ流れの前の実行の要件を引き継ぐので、前の実行へさかのぼる。
 * ほかの実行は、要件を自分で書く。要件がなければ、読み戻せなかったか、要件を通らないパターンなので、さかのぼらない。違う要件の本文を見せないため。
 * さかのぼる順は、実行の回(`attempt`)で決める。渡された並びは始めた時刻の順なので、時計が戻ると、回の順と食い違うため。
 * 選ぶ要件は、サーバーが子の説明に使う要件(`findLatestOfFlow`)と同じで、テストが確かめる。
 *
 * @param runs 作業項目の実行。並びは問わない。
 * @param runId 設計を書いた実行の ID。
 * @returns 受け入れ条件の本文。1件目が、番号1である。要件が見つからなければ空。
 */
export function criteriaOfDesign(
  runs: readonly Pick<
    Run,
    "id" | "attempt" | "requirements" | "designRedo" | "continuesInputRequest"
  >[],
  runId: string,
): readonly string[] {
  const design = runs.find((run) => run.id === runId);
  if (design === undefined) return [];
  const source = runs
    .filter((run) => run.attempt <= design.attempt)
    .toSorted((a, b) => b.attempt - a.attempt)
    .find(
      (run) =>
        run.requirements !== null ||
        (run.designRedo === null && run.continuesInputRequest === null),
    );
  return source?.requirements?.acceptanceCriteria ?? [];
}

/**
 * 文書の行に添える、人が承認した事実の文。
 *
 * @param content 実行の要件か設計。
 * @param now 今の時刻(エポックからのミリ秒)。日付を、今日なら省いて書くのに使う。
 * @returns 承認の文(`12月15日 0:20 に承認`)。承認していなければ undefined。
 */
export function approvedTextOf(
  content: Pick<RequirementsView | DesignView, "approvedAt">,
  now: number,
): string | undefined {
  return content.approvedAt === null
    ? undefined
    : `${formatDateTime(new Date(content.approvedAt), new Date(now))} に承認`;
}

/**
 * 「この要件で進める」「この設計で進める」を断られた(409)後に、実行を読み直した結果から、エラーのトーストの文を決める。
 *
 * 確認を待つ実行でなくなっていれば、ほかの画面か要求が承認して、もう進んでいる(または中止された)。読み直した画面が伝えるので、文を出さない。
 * 待つ文書の指紋が、見せた指紋と違えば、見せていない文書があるので、もう一度確かめるよう伝える。
 * 同じままなら、作業のフォルダがないことを伝える。
 *
 * @param shownDigest 画面が見せた文書の指紋。
 * @param reread 読み直した実行。新しい順。項目がなくなっていれば undefined。
 * @returns エラーのトーストの文。出さないときは undefined。
 */
export function gateConflictMessage(
  shownDigest: string,
  reread: readonly GateFields[] | undefined,
): string | undefined {
  const gate = gateOf(reread ?? []);
  if (gate === undefined) return undefined;
  return gate.content.digest === shownDigest
    ? CI_FILES_WORKTREE_MISSING_MESSAGE
    : GATE_DOCUMENT_TEXTS[gate.document].staleMessage;
}

/**
 * 承認のボタンの近くに添える、承認の効き目の1行。
 *
 * 子に分ける案のある設計と、決まっていない点があるときだけ出す。
 * 分ける案は、承認で子を足し、項目が子を待つことを言う。決まっていない点は、承認が、文書の勧めを受け入れることになるため(実装の頼みにも、そう伝える)。
 * 両方あるときは、分ける案の文を先に、1つの段落にする。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。
 * @returns 1行の文。子に分ける案も、決まっていない点もなければ undefined。
 */
export function approvalEffectOf(gate: GateContent): string | undefined {
  const parts = [
    ...(gate.document === "design" &&
    // `!== null` は、後ろで子の数を読むために、型を絞る。
    gate.content.split !== null &&
    proposesSplit(gate.content)
      ? [DESIGN_SPLIT_TEXTS.approvalEffect(gate.content.split.children.length)]
      : []),
    ...(gate.content.openQuestions.length === 0
      ? []
      : [GATE_DOCUMENT_TEXTS[gate.document].approvalEffect]),
  ];
  return parts.length === 0 ? undefined : parts.join("");
}
