import type { Run } from "@/client/features/work-items/api/work-items-api";
import { CI_FILES_WORKTREE_MISSING_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";
import type { unansweredOf } from "@/client/features/work-items/lib/question-answers";
import { formatDateTime } from "@/shared/date-format";
import { leftMustObjections } from "@/shared/design-refutation-text";
import {
  COMBINED_GATE_TEXTS,
  DESIGN_SPLIT_TEXTS,
  type DesignView,
  GATE_DOCUMENT_TEXTS,
  GATE_WARNING_TEXTS,
  type GateDocument,
  pointsOutside,
  proposesSplit,
  QUESTION_TEXTS,
  type RequirementsView,
} from "@/shared/gate-document-text";
import {
  type Gate,
  type GateContent,
  type GateFields,
  gateOf,
  requirementsRunOf,
  type RequirementsSourceFields,
  type UnapprovedRequirements,
  unapprovedRequirementsOf,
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

/** 画面のモックアップの直しを頼む先。開いたときに画面が見せていた、実行と設計の指紋と、見本で仮に決めたことである。 */
export type MockupRedoTarget = {
  readonly runId: string;
  readonly digest: string;
  readonly assumptions: readonly string[];
};

/**
 * 「モックアップを直す」の対象を決める。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。待っていなければ undefined。
 * @returns 直しの対象。設計の確認でないときと、サーバーが頼めないとしたとき(見本がない、上限に達したなど)は undefined。
 */
export function mockupRedoTargetOf(
  gate: Gate<{ readonly id: string }> | undefined,
): MockupRedoTarget | undefined {
  if (gate?.document !== "design" || !gate.content.mockupRedoable) {
    return undefined;
  }
  const { digest, mockup } = gate.content;
  return {
    runId: gate.run.id,
    digest,
    assumptions: mockup?.outcome === "drawn" ? mockup.assumptions : [],
  };
}

/**
 * 枠に描く見本の鍵。実行か見本の版が替わると、違う値になる。
 *
 * @param gate 実行の要件か設計。
 * @param runId 文書を書いた実行の ID。
 * @returns 鍵。描けた見本がなければ undefined。
 */
export function mockupKeyOf(
  gate: GateContent,
  runId: string,
): string | undefined {
  return gate.document === "design" && gate.content.mockup?.outcome === "drawn"
    ? `${runId}:${gate.content.mockupVersion}`
    : undefined;
}

/**
 * 見本の枠の状態。
 *
 * - `loading`: 読んでいるか、枠が描き終わっていない
 * - `failed`: 読めなかった。読み直している間も含む
 * - `shown`: 枠が描き終わった
 */
export type MockupState = "loading" | "failed" | "shown";

/** 見本の部品が、最後に伝えた状態。`key` は、どの見本のことか(`mockupKeyOf`)。 */
export type MockupDisplay = {
  readonly key: string;
  readonly state: MockupState;
};

/**
 * 確認を待つ設計の、今の見本の状態。`shown` でない間は、見ていない見本を承認させないよう、承認を止める。
 *
 * 伝わった状態が今の見本のものでなければ、`loading` とみなす。版が替わった最初の描画から、承認を止めるためである。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。
 * @param display 見本の部品が、最後に伝えた状態。まだなければ undefined。
 * @returns 状態。描けた見本がなく、見本を待たずに承認できる確認では undefined。
 */
export function mockupStateOf(
  gate: Gate<{ readonly id: string }>,
  display: MockupDisplay | undefined,
): MockupState | undefined {
  const key = mockupKeyOf(gate, gate.run.id);
  if (key === undefined) return undefined;
  return display?.key === key ? display.state : "loading";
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
 * 実行の設計が前提にした要件の、受け入れ条件の本文。分ける案のサブタスクが受け持つ条件の番号を、本文に直すのに使う。
 *
 * @param runs タスクの実行。並びは問わない。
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
 * @param reread 読み直した実行。新しい順。タスクがなくなっていれば undefined。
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

// 戻しにくい変更の知らせ。設計の要点があれば、取り返しがつかないことと戻し方は、そこに書いてあるので、書いていないときだけ知らせる。
function undoWarningsOf(
  {
    details,
    decision,
    overview,
  }: Pick<DesignView, "details" | "decision" | "overview">,
  judgedHardToUndo: boolean,
): readonly string[] {
  const migrates = details?.sections.some(({ kind }) => kind === "migration");
  if (overview === null) {
    if (migrates === true || (decision?.irreversible.length ?? 0) > 0) {
      return [GATE_WARNING_TEXTS.hardToUndo];
    }
    return judgedHardToUndo ? [GATE_WARNING_TEXTS.judgedHardToUndo] : [];
  }
  if (overview.irreversible.length > 0 || overview.rollback !== null) return [];
  if (migrates === true) return [GATE_WARNING_TEXTS.unshownMigration];
  return judgedHardToUndo ? [GATE_WARNING_TEXTS.judgedButNotWritten] : [];
}

// 設計を承認する前に、人に知らせること。残った MUST の反論(読み戻せない記録を含む)と、戻しにくい変更である。
// どれも、門をまとめた流れを止める理由になる(サーバーの `holdsAtGate`)。
function designWarningsOf(
  gate: GateContent,
  judgedHardToUndo: boolean,
): readonly string[] {
  if (gate.document !== "design") return [];
  const { refutation } = gate.content;
  const left = leftMustObjections(refutation).length;
  return [
    ...(left === 0 ? [] : [GATE_WARNING_TEXTS.leftMust(left)]),
    ...(refutation?.reason === "unreadable_record"
      ? [GATE_WARNING_TEXTS.unreadableRefutation]
      : []),
    ...undoWarningsOf(gate.content, judgedHardToUndo),
  ];
}

// 答えていない問いを残して承認すると、起きること。
function leftEffectsOf(
  unanswered: ReturnType<typeof unansweredOf> = { recommended: 0, open: 0 },
): readonly string[] {
  return unanswered.recommended + unanswered.open === 0
    ? []
    : [QUESTION_TEXTS.unansweredEffect(unanswered)];
}

/**
 * 承認のボタンの近くに添える、承認の効き目の1行。
 *
 * サブタスクに分ける案のある設計と、決まっていない点と、直さなかった MUST の反論と、戻しにくい変更(設計の「移行と戻し方」の節、取り返しがつかないこと、着手の前の判断)があるときだけ出す。
 * 反論と戻しにくい変更は、承認の前に確かめてほしいことなので、先に言う。
 * 分ける案は、承認でサブタスクを足し、タスクがサブタスクを待つことを言う。決まっていない点は、承認が、文書の勧めを受け入れることになるため(実装の頼みにも、そう伝える)。
 * 両方あるときは、分ける案の文を先に、1つの段落にする。
 *
 * 要件と設計の門をまとめた確認では、いつも出す。1回の承認が両方を受け入れることを先に言い、決まっていない点は、両方の件数を言う。
 *
 * @param gate 確認を待っている実行と文書(`gateOf`)。
 * @param requirements 設計と一緒に承認する要件(`unapprovedRequirementsOf`)。なければ undefined。
 * @param judgedHardToUndo 着手の前のパターンの判断が、間違えると戻しにくい変更としたか(API の `patternHardToUndo`)。
 * @param answering 要点の問いと、まだ答えていない問いの数(`unansweredOf`)。問いに入っている点は、人が答えるので、勧めを受け入れることの文を出さない。問いを見せていなければ省く。
 * @returns 1行の文。出すことがなければ undefined。
 */
export function approvalEffectOf(
  gate: GateContent,
  requirements?: UnapprovedRequirements,
  judgedHardToUndo = false,
  answering?: {
    readonly questions: Parameters<typeof pointsOutside>[1];
    readonly unanswered: ReturnType<typeof unansweredOf>;
  },
): string | undefined {
  const outside = (points: readonly string[]) =>
    pointsOutside(points, answering?.questions ?? []).length;
  const left = leftEffectsOf(answering?.unanswered);
  const children =
    gate.document === "design" &&
    // `!== null` は、後ろでサブタスクの数を読むために、型を絞る。
    gate.content.split !== null &&
    proposesSplit(gate.content)
      ? gate.content.split.children.length
      : undefined;
  const open = outside(gate.content.openQuestions);
  const warnings = designWarningsOf(gate, judgedHardToUndo);
  if (requirements === undefined) {
    const parts = [
      ...warnings,
      ...(children === undefined
        ? []
        : [DESIGN_SPLIT_TEXTS.approvalEffect(children)]),
      ...(open === 0
        ? []
        : [GATE_DOCUMENT_TEXTS[gate.document].approvalEffect]),
      ...left,
    ];
    return parts.length === 0 ? undefined : parts.join("");
  }
  const required = outside(requirements.content.openQuestions);
  return [
    ...warnings,
    COMBINED_GATE_TEXTS.approvalEffect,
    ...(children === undefined
      ? []
      : [DESIGN_SPLIT_TEXTS.splitEffect(children)]),
    ...(required === 0 && open === 0
      ? []
      : [COMBINED_GATE_TEXTS.openQuestionsEffect(required, open)]),
    ...left,
  ].join("");
}
