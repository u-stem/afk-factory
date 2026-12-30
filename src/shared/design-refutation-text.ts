import {
  DESIGN_SECTION_LABELS,
  DESIGN_SECTION_TITLES,
  DESIGN_SPLIT_TEXTS,
  type DesignView,
  REQUIREMENTS_SECTION_LABELS,
} from "@/shared/gate-document-text";
import { limitPlaceText } from "@/shared/limit-place-text";

/** 設計の反証の記録。API の実行の `design.refutation` である。 */
export type DesignRefutationView = NonNullable<DesignView["refutation"]>;

/** 設計への反論と、その答え。 */
export type ObjectionView = DesignRefutationView["objections"][number];

/**
 * 設計の反証の言葉。画面と `afktory show` が、同じ言葉を使う。
 *
 * - `label`: 反証の節の見出しと、結果の行の名前
 * - `evidence`: 反論の証拠の見出し
 * - `answers`: 反論への答えの表示名。直したかは、確かめていないので、エージェントの答えとして言う
 * - `reasons`: 答えの理由の見出し
 * - `dropped`: 受け取らなかった反論の見出し
 */
export const REFUTATION_TEXTS = {
  label: "反証",
  evidence: "証拠",
  answers: { fixed: "直したと回答", declined: "直さないと回答" },
  unanswered: "回答なし",
  reasons: { fixed: "直した内容", declined: "直さない理由" },
  dropped: "受け取らなかった反論",
} as const satisfies {
  readonly answers: Record<
    NonNullable<ObjectionView["answer"]>["status"],
    string
  >;
  readonly reasons: Record<
    NonNullable<ObjectionView["answer"]>["status"],
    string
  >;
} & Record<string, unknown>;

// 起動を終えられなかった理由のうち、反証と、その答えが、同じ文を使うもの。工程の上限の文は、工程の名前を言うので、それぞれが持つ。
const LAUNCH_STOP_TEXTS = {
  run_budget: "1回の実行の金額の上限に達したため",
  run_time: "1回の実行の時間の上限に達したため",
  run_limit: "実行の上限に達したため",
  agent_error: "エージェントの起動が終わらなかったため",
} as const;

// 反証を見送った理由と、終えられなかった理由の文。サーバーの理由の値(`src/server/domain/design-refutation.ts`)ごとに持つ。値が増えたら、型検査が文を足すまで通らない。
const REASON_TEXTS = {
  ...LAUNCH_STOP_TEXTS,
  budget_cap: "設計の反証の金額の上限に達したため",
  time_cap: "設計の反証の時間の上限に達したため",
  budget_short: "1回の実行の残りの金額が足りなかったため",
  time_short: "1回の実行の残りの時間が足りなかったため",
  no_report: "決まった形の反論が得られなかったため",
  unreadable_record: "保存した反証を読み込めなかったため",
} as const satisfies Record<
  NonNullable<DesignRefutationView["reason"]>,
  string
>;

// 反論への答えを得られなかった理由の文。値が増えたら、型検査が文を足すまで通らない。
const ANSWER_STOP_TEXTS = {
  ...LAUNCH_STOP_TEXTS,
  budget_cap: "反論への答えの金額の上限に達したため",
  time_cap: "反論への答えの時間の上限に達したため",
  no_answer: "決まった形の回答が得られなかったため",
} as const satisfies Record<
  NonNullable<DesignRefutationView["answerStop"]>,
  string
>;

// 反論を受け取らなかった理由の文。値が増えたら、型検査が文を足すまで通らない。
const DROP_REASON_TEXTS = {
  no_evidence: "見出しか本文か証拠がないため",
  evidence_not_found: "証拠の場所か番号が見つからないため",
  over_count: "件数の上限を超えたため",
} as const satisfies Record<
  DesignRefutationView["dropped"][number]["reason"],
  string
>;

/**
 * 反論を受け取らなかった理由の文。
 *
 * @param reason 理由の値。
 */
export function dropReasonText(
  reason: DesignRefutationView["dropped"][number]["reason"],
): string {
  return DROP_REASON_TEXTS[reason];
}

/**
 * 反論が、設計のどこへのものかの言葉。設計の節の見出しと同じである。
 *
 * @param about 反論の指す所。
 */
export function objectionSubjectText(about: ObjectionView["about"]): string {
  switch (about) {
    case "approach":
      return DESIGN_SECTION_LABELS.approach;
    case "impact":
      return DESIGN_SECTION_LABELS.impact;
    case "split":
      return DESIGN_SPLIT_TEXTS.heading;
    default:
      return DESIGN_SECTION_TITLES[about];
  }
}

/**
 * 反論の証拠1件の文。コードの場所か、要件の条件の番号である。
 *
 * @param evidence 証拠。
 * @returns `src/a.ts:12` か「受け入れ条件 3」の形の文。
 */
export function objectionEvidenceText(
  evidence: ObjectionView["evidence"][number],
): string {
  switch (evidence.kind) {
    case "code":
      return evidence.line === null
        ? evidence.path
        : `${evidence.path}:${evidence.line}`;
    case "criterion":
      return `${REQUIREMENTS_SECTION_LABELS.acceptanceCriteria} ${evidence.number}`;
    case "constraint":
      return `${REQUIREMENTS_SECTION_LABELS.constraints} ${evidence.number}`;
  }
}

/**
 * 直されずに残った MUST の反論。直さないと答えたものと、答えを得られなかったものである。
 *
 * サーバーは、この反論が残ると、要件と設計の門をまとめた流れも止める(`leavesMust`。src/server/domain/design-refutation.ts)。同じ判断かを、テストが確かめる。
 *
 * @param refutation 反証の記録。記録がなければ null。
 */
export function leftMustObjections(
  refutation: DesignRefutationView | null,
): readonly ObjectionView[] {
  return (refutation?.objections ?? []).filter(
    ({ label, answer }) => label === "must" && answer?.status !== "fixed",
  );
}

// 結果の1行を決めるタスク。
type RefutationResultView = Pick<
  DesignRefutationView,
  "outcome" | "reason" | "objections" | "dropped" | "answerStop"
> | null;

/**
 * 直されずに残った MUST の反論のほかを、畳む行の文。
 *
 * @param objections ほかの反論の件数。
 * @param dropped 受け取らなかった反論の件数。どちらかは、1件以上である。
 * @returns 「ほかの反論2件、受け取らなかった反論1件」の形の文。
 */
export function otherObjectionsText(
  objections: number,
  dropped: number,
): string {
  return [
    ...(objections === 0 ? [] : [`ほかの反論${objections}件`]),
    ...(dropped === 0 ? [] : [`${REFUTATION_TEXTS.dropped}${dropped}件`]),
  ].join("、");
}

// 反論の件数と、答えごとの件数の句。答えを得られなかったときは、その理由を言う。
function objectionCountText({
  objections,
  answerStop,
}: Pick<DesignRefutationView, "objections" | "answerStop">): string {
  const count = `反論${objections.length}件`;
  if (answerStop !== null) {
    return `${count}（答えを得られませんでした。${ANSWER_STOP_TEXTS[answerStop]}）`;
  }
  const answered = (status: "fixed" | "declined") =>
    objections.filter(({ answer }) => answer?.status === status).length;
  const parts = [
    ["直した", answered("fixed")],
    ["直さなかった", answered("declined")],
  ] as const;
  const said = parts
    .filter(([, number]) => number > 0)
    .map(([label, number]) => `${label}${number}件`);
  return `${count}（${said.join("、")}）`;
}

/**
 * 設計の反証の結果を、名前を付けた1行にする。
 *
 * 言うのは、ファクトリーが数えた件数と、決めた理由だけである。反論の文は、エージェントが書いた文なので、ここに入れない。
 * 記録がないことと、反論がなかったことは、別に言う。反証より前に書いた設計は、記録がない。
 *
 * @param refutation 反証の記録。記録がなければ null。
 * @returns 「反証: 反論3件（直した2件、直さなかった1件）」の形の文。
 */
export function refutationLine(refutation: RefutationResultView): string {
  return `${REFUTATION_TEXTS.label}: ${refutationResultText(refutation)}`;
}

/**
 * 結果の1行(`refutationLine`)から、名前を除いた文。見出しの下に置くときに使う。
 *
 * @param refutation 反証の記録。記録がなければ null。
 */
export function refutationResultText(refutation: RefutationResultView): string {
  if (refutation === null) return "記録なし";
  const { outcome, reason, objections, dropped } = refutation;
  if (outcome === "refuted") {
    if (objections.length > 0) return objectionCountText(refutation);
    // 受け取らなかった反論があるときに、反論がなかったとは言わない。
    return dropped.length === 0
      ? "反論はありませんでした"
      : `受け取れる反論はありませんでした（受け取らなかった反論${dropped.length}件）`;
  }
  const why = reason === null ? "" : `（${REASON_TEXTS[reason]}）`;
  return outcome === "skipped"
    ? `見送りました${why}`
    : `行えませんでした${why}`;
}

/**
 * 反証か、反論への答えが、上限のために終わらなかったか見送ったときの、その上限を変えられる場所の文。
 *
 * @param refutation 反証の記録。記録がなければ null。
 * @returns 場所の文。上限の理由でなければ undefined。
 */
export function refutationLimitPlaceText(
  refutation: RefutationResultView,
): string | undefined {
  return limitPlaceText(refutation?.reason ?? refutation?.answerStop);
}
