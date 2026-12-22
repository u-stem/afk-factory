import type { Run } from "@/client/features/work-items/api/work-items-api";
import { CI_FILES_WORKTREE_MISSING_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";
import { formatDateTime } from "@/shared/date-format";
import {
  COMBINED_GATE_TEXTS,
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
  /** 要件と設計の門をまとめた確認から、要件をやり直すか。ダイアログの説明が変わる。 */
  readonly combined?: boolean;
};

/** 承認のない要件。設計の確認が、設計と一緒に承認する要件である。`runId` は、要件を書いた実行。 */
export type UnapprovedRequirements = {
  readonly runId: string;
  readonly content: RequirementsView;
};

/** 実行の設計が前提にした要件を引くのに使う、実行の項目。 */
type RequirementsSourceFields = Pick<
  Run,
  "id" | "attempt" | "requirements" | "designRedo" | "continuesInputRequest"
>;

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
 * サーバーが、要件を頼める実行にだけ、要件の指紋(`requirementsRedoDigestAtDesign`)を渡す。
 * 渡していなければ(上限に達したときと、要件を通らないパターン)、出さない。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。待っていなければ undefined。
 * @param requirements 設計と一緒に承認する要件(`unapprovedRequirementsOf`)。承認済みなら undefined。
 * @returns やり直しの対象。設計の確認でないときと、頼めないときは undefined。
 */
export function requirementsRedoTargetOf(
  gate:
    | Gate<{
        readonly id: string;
        readonly requirementsRedoDigestAtDesign: string | null;
      }>
    | undefined,
  requirements?: UnapprovedRequirements,
): RedoTarget | undefined {
  if (gate?.document !== "design") return undefined;
  const digest = gate.run.requirementsRedoDigestAtDesign;
  return digest === null
    ? undefined
    : {
        document: "requirements",
        gate: "design",
        runId: gate.run.id,
        digest,
        ...(requirements === undefined ? {} : { combined: true }),
      };
}

/**
 * 実行が記録した、要件と設計。要件、設計の順で、記録のない文書は含めない。
 *
 * 確認の節が、この実行の文書を開いて出している間は、その文書だけを含めない。閉じた行を、節に重ねて出さないため。
 * 要件と設計の両方を書いた実行が設計の確認を待つときは、要件の行は残る。
 * 要件と設計の門をまとめた確認は、両方を節に出すので、両方の行を含めない。
 *
 * @param run 実行の ID と、要件と設計。
 * @param shown 節が開いて出している、実行と文書の並び。出していなければ省く。
 */
export function recordedDocumentsOf(
  run: Pick<Run, "id" | "requirements" | "design">,
  shown: readonly {
    readonly runId: string;
    readonly document: GateDocument;
  }[] = [],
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
    ({ document }) =>
      !shown.some(
        (gate) => gate.runId === run.id && gate.document === document,
      ),
  );
}

/**
 * 実行の設計が前提にした要件を持つ実行を返す。
 *
 * 設計のやり直しと、入力待ちの続きの実行は、要件を書かず、同じ流れの前の実行の要件を引き継ぐので、前の実行へさかのぼる。
 * ほかの実行は、要件を自分で書く。要件がなければ、読み戻せなかったか、要件を通らないパターンなので、さかのぼらない。違う要件を見せないため。
 * さかのぼる順は、実行の回(`attempt`)で決める。渡された並びは始めた時刻の順なので、時計が戻ると、回の順と食い違うため。
 * 選ぶ要件は、サーバーが子の説明と承認に使う要件(`findLatestOfFlow`)と同じで、テストが確かめる。
 */
function requirementsRunOf<T extends RequirementsSourceFields>(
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
 * 実行の設計が前提にした要件の、受け入れ条件の本文。分ける案の子が受け持つ条件の番号を、本文に直すのに使う。
 *
 * @param runs 作業項目の実行。並びは問わない。
 * @param runId 設計を書いた実行の ID。
 * @returns 受け入れ条件の本文。1件目が、番号1である。要件が見つからなければ空。
 */
export function criteriaOfDesign(
  runs: readonly RequirementsSourceFields[],
  runId: string,
): readonly string[] {
  return requirementsRunOf(runs, runId)?.requirements?.acceptanceCriteria ?? [];
}

/**
 * 設計の確認で、設計と一緒に承認する要件を返す。
 *
 * ファクトリーがパターンを選んだ項目は、要件の後で止まらないので、設計の確認に、承認のない要件がある。
 * 人が要件を承認した後の設計の確認では、返さない。
 *
 * @param runs 作業項目の実行。並びは問わない。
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
 * 一緒に承認する要件の指紋が、見せた指紋と違うときも、同じである。
 * 同じままなら、作業のフォルダがないことを伝える。
 *
 * @param shownDigest 画面が見せた文書の指紋。
 * @param reread 読み直した実行。新しい順。項目がなくなっていれば undefined。
 * @param shownRequirementsDigest 画面が一緒に見せた要件の指紋。見せていなければ省く。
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
    : CI_FILES_WORKTREE_MISSING_MESSAGE;
}

/**
 * 承認のボタンの近くに添える、承認の効き目の1行。
 *
 * 子に分ける案のある設計と、決まっていない点があるときだけ出す。
 * 分ける案は、承認で子を足し、項目が子を待つことを言う。決まっていない点は、承認が、文書の勧めを受け入れることになるため(実装の頼みにも、そう伝える)。
 * 両方あるときは、分ける案の文を先に、1つの段落にする。
 *
 * 要件と設計の門をまとめた確認では、いつも出す。1回の承認が両方を受け入れることを先に言い、決まっていない点は、両方の件数を言う。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。
 * @param requirements 設計と一緒に承認する要件(`unapprovedRequirementsOf`)。なければ undefined。
 * @returns 1行の文。出すことがなければ undefined。
 */
export function approvalEffectOf(
  gate: GateContent,
  requirements?: UnapprovedRequirements,
): string | undefined {
  const children =
    gate.document === "design" &&
    // `!== null` は、後ろで子の数を読むために、型を絞る。
    gate.content.split !== null &&
    proposesSplit(gate.content)
      ? gate.content.split.children.length
      : undefined;
  const open = gate.content.openQuestions.length;
  if (requirements === undefined) {
    const parts = [
      ...(children === undefined
        ? []
        : [DESIGN_SPLIT_TEXTS.approvalEffect(children)]),
      ...(open === 0
        ? []
        : [GATE_DOCUMENT_TEXTS[gate.document].approvalEffect]),
    ];
    return parts.length === 0 ? undefined : parts.join("");
  }
  const required = requirements.content.openQuestions.length;
  return [
    COMBINED_GATE_TEXTS.approvalEffect,
    ...(children === undefined
      ? []
      : [DESIGN_SPLIT_TEXTS.splitEffect(children)]),
    ...(required === 0 && open === 0
      ? []
      : [COMBINED_GATE_TEXTS.openQuestionsEffect(required, open)]),
  ].join("");
}
