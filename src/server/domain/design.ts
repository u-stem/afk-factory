import type { ApprovalEntry } from "@/server/domain/approval-entry";
import {
  type DesignDecision,
  readDecision,
} from "@/server/domain/design-decision";
import type { MockupSummary } from "@/server/domain/design-mockup";
import type { DesignOverview } from "@/server/domain/design-overview";
import {
  checkSections,
  DESIGN_SECTION_KINDS,
  type DesignDetails,
  type DesignSection,
  type DesignSectionKind,
  type DesignSectionProblem,
  orderedSections,
} from "@/server/domain/design-sections";
import type { GivenAnswer } from "@/server/domain/gate-answers";
import {
  checkLines,
  clip,
  type ExceededField,
  oneLine,
  type Tally,
} from "@/server/domain/report-text";
import { countGraphemes } from "@/server/domain/validation";
import {
  checkChildSections,
  checkSplit,
  childDescription,
  type ChildDescriptionInput,
  type ChildSectionProblem,
  type DesignChild,
  type DesignSplit,
  type SplitContext,
  type SplitProblem,
} from "@/server/domain/work-item-split";

/**
 * 設計の、金額と時間の上限の既定と、予備。上限は設定で変えられる(`stage-limits.ts`)。予備は設定にしない。
 *
 * `capUsd` と `capMs` は、設計のセッションに掛ける上限で、実行の上限の内側で効く。
 * 中断して再開した分も含め、設計の起動の合計に掛ける。
 * `reserveUsd` と `reserveMs` は、設計の後に、実装を始める分として、実行の残りに取っておく。
 * 実行の残りから予備を引いた分が、上限に足りないときは、その分まで上限を狭める(`documentCap`)。
 */
export const DESIGN_LIMITS = {
  capUsd: 5,
  capMs: 15 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

/**
 * 設計の、欄ごとの長さの上限(コードポイントの数)と、件数の上限。
 *
 * 上限を超えた答えは、切らずに、受け取らない(`readDesign`)。書き直させる。
 */
export const DESIGN_FIELD_LIMITS = {
  summary: 300,
  approach: 8000,
  impact: 2000,
  section: 2000,
  files: 30,
  file: 200,
  openQuestions: 10,
  openQuestion: 300,
  children: 8,
  childTitle: 200,
  childDescription: 4000,
  noSplitReason: 300,
} as const;

/**
 * 設計。エージェントが、実装の前に、何をどう変えるかを書いたもの。
 *
 * 実装のセッションの最初の頼みに、計画として渡す。人が読んで承認する前の文でもあるので、エージェントが書いた文である。
 */
export type Design = {
  /** 設計の要約。1行。 */
  readonly summary: string;
  /** 何をどう変えるか。Markdown を使ってよい。 */
  readonly approach: string;
  /** 変える見込みのファイルのパス。空でもよい。 */
  readonly files: readonly string[];
  /** 実装の前に決まっていない点。空でもよい。 */
  readonly openQuestions: readonly string[];
  /**
   * 分ける案。欄を足す前に保存した設計だけが、欄を持たない。
   *
   * 案のない設計を、欄を足す前と同じに読み、同じ指紋にするため(`canonicalDesignText`)。
   */
  readonly split?: DesignSplit;
  /**
   * 影響の範囲と、当てはまる節。欄を足す前に保存した設計だけが、欄を持たない。
   *
   * 案(`split`)と同じ理由で、欄のない設計を、欄を足す前と同じに読む。
   */
  readonly details?: DesignDetails;
  /**
   * 人が承認するかの判断に使うこと。欄を足す前に保存した設計だけが、欄を持たない。
   *
   * 案(`split`)と同じ理由で、欄のない設計を、欄を足す前と同じに読む。
   */
  readonly decision?: DesignDecision;
};

/**
 * エージェントが埋めた欄。形(文字列と並び)は確かめてあり、長さと件数はまだ見ていない。
 */
export type DesignDraft = {
  readonly summary: string;
  readonly approach: string;
  readonly files: readonly string[];
  readonly openQuestions: readonly string[];
  readonly split: DesignSplit;
  readonly impact: string;
  readonly sections: readonly DesignSection[];
  /** 当てはまらない節の種類。書き忘れと見分けるために答えさせ、設計には残さない。書いた節から分かるため。 */
  readonly notApplicable: readonly DesignSectionKind[];
  /** 欄がないか、形が合わなければ null。 */
  readonly decision: DesignDecision | null;
};

/**
 * 設計が、戻しにくい変更だと書いているかを答える。「移行と戻し方」の節か、取り返しがつかないことがあるときである。
 *
 * @param design 設計の、節と、承認の判断に使うこと。
 */
export function saysHardToUndo({
  details,
  decision,
}: Pick<Design, "details" | "decision">): boolean {
  return (
    details?.sections.some(({ kind }) => kind === "migration") === true ||
    (decision?.irreversible.length ?? 0) > 0
  );
}

/** 上限を超えた欄の名前。 */
export type DesignField =
  | "summary"
  | "approach"
  | "impact"
  | "section"
  | "file"
  | "files"
  | "openQuestion"
  | "openQuestions"
  | "children"
  | "childTitle"
  | "childDescription"
  /** サブタスクの説明。エージェントの欄ではなく、ファクトリーが組み立てる文(`childDescription`)である。 */
  | "childItemDescription"
  | "noSplitReason"
  /** 承認の判断に使うことの欄。件数を超えたときは、何件目か(`position`)を持たない。 */
  | keyof DesignDecision;

/** 上限を超えた欄。 */
export type ExceededDesignLimit = ExceededField<DesignField>;

/** 形も長さも合う設計を、受け取らない理由。分ける案のものと、影響の範囲と節のものと、承認の判断に使うことの欄がないか、形が合わないこと(`no_decision`)がある。 */
export type DesignProblem =
  DesignSectionProblem | SplitProblem | ChildSectionProblem | "no_decision";

/**
 * エージェントの設計の読み取り結果。
 *
 * 上限を超えた答えは、切って受け取らず、受け取らない(`over_limit`)。切ると、方針の後ろの手順や、ファイルの1件、決まっていない点の1件が、黙って消えるため。
 * 人は、切られた設計を、書かれたとおりのものと思って承認してしまう。呼ぶ側が、超えた上限を伝えて、短く書き直させる。
 */
export type DesignReading =
  | { readonly kind: "read"; readonly design: Design }
  | {
      readonly kind: "invalid";
      /** 決まりに合わない理由。形が合わないか、要約か方針が空のときは持たない。 */
      readonly problem?: DesignProblem;
      /** 理由に当たる節の種類。節の理由だけが持つ。 */
      readonly kinds?: readonly DesignSectionKind[];
    }
  | {
      readonly kind: "over_limit";
      readonly exceeded: readonly ExceededDesignLimit[];
    };

/**
 * エージェントが埋めた欄を、上限と照らして、設計にする。
 *
 * 上限を超えた欄があれば、設計にしない。超えた欄と上限を返す(`over_limit`)。
 * 要約は、1行にする。改行と続く空白は、空白1つにする。ファイルと決まっていない点は、1行ずつにそろえ、空の行は落とす。
 * 要約か方針が空なら、設計にならない(`invalid`)。形が合わない答えと同じに扱い、呼ぶ側が頼み直す。
 * 分ける案は、サブタスクの題と分けない理由を1行にそろえ、分けない理由があるかと、サブタスクどうしの組み立てを確かめる(`checkSplit`)。
 * 影響の範囲があるかと、すべての節を考えたかを確かめる(`checkSections`)。節は、決まった順に並べる。
 * サブタスクに当てはまる節が、設計の節と合うかも確かめる(`checkChildSections`)。
 * 承認の判断に使うことの欄があるかも確かめる。中身が空でもよいが、欄がないと、当てはまらないのか書き忘れたのかを見分けられない。
 * どれかが合わなければ、理由を持たせて、設計にしない(`invalid`)。2つ以上なら、上から先に見つけた理由にする。
 *
 * @param draft 形を確かめた、エージェントの欄。長さと件数はまだ見ていない。
 * @param context 分ける案を確かめる文脈。分けてよいかと、受け入れ条件の件数。
 * @returns 設計か、読めなかった理由。
 */
export function readDesign(
  draft: DesignDraft,
  context: SplitContext,
): DesignReading {
  const limits = DESIGN_FIELD_LIMITS;
  const exceeded: ExceededDesignLimit[] = [];
  const summaryTally: Tally = { truncated: false };
  const summary = oneLine(draft.summary, limits.summary, summaryTally);
  if (summaryTally.truncated) {
    exceeded.push({ field: "summary", limit: limits.summary });
  }
  const approachTally: Tally = { truncated: false };
  const approach = clip(draft.approach, limits.approach, approachTally);
  if (approachTally.truncated) {
    exceeded.push({ field: "approach", limit: limits.approach });
  }
  const details = readDetails(draft, exceeded);
  const files = checkLines(
    draft.files,
    { count: limits.files, max: limits.file },
    { list: "files", item: "file" },
    exceeded,
  );
  const openQuestions = checkLines(
    draft.openQuestions,
    { count: limits.openQuestions, max: limits.openQuestion },
    { list: "openQuestions", item: "openQuestion" },
    exceeded,
  );
  const split = readSplit(draft.split, exceeded);
  const judged =
    draft.decision === null ? undefined : readDecision(draft.decision);
  exceeded.push(...(judged?.exceeded ?? []));
  if (exceeded.length > 0) return { kind: "over_limit", exceeded };
  if (summary === "" || approach === "") return { kind: "invalid" };
  const refusal = checkSections({
    ...details,
    notApplicable: draft.notApplicable,
  });
  if (refusal !== undefined) return { kind: "invalid", ...refusal };
  const problem = checkSplit(split, context);
  if (problem !== undefined) return { kind: "invalid", problem };
  const unmatched = checkChildSections(
    split,
    details.sections.map(({ kind }) => kind),
  );
  if (unmatched !== undefined) return { kind: "invalid", ...unmatched };
  if (judged === undefined) return { kind: "invalid", problem: "no_decision" };
  return {
    kind: "read",
    design: {
      summary,
      approach,
      files,
      openQuestions,
      split,
      details,
      decision: judged.decision,
    },
  };
}

// 影響の範囲と節を、上限と照らして、そろえる。超えた欄は `exceeded` に足す。切らない。
// 節の位置は、エージェントが書いた並びで数える。頼み直す文で、直す節が分かるようにするため。
function readDetails(
  draft: Pick<DesignDraft, "impact" | "sections">,
  exceeded: ExceededDesignLimit[],
): DesignDetails {
  const limits = DESIGN_FIELD_LIMITS;
  const impactTally: Tally = { truncated: false };
  const impact = clip(draft.impact, limits.impact, impactTally);
  if (impactTally.truncated) {
    exceeded.push({ field: "impact", limit: limits.impact });
  }
  const sections = draft.sections.map((section, index): DesignSection => {
    const tally: Tally = { truncated: false };
    const text = clip(section.text, limits.section, tally);
    if (tally.truncated) {
      exceeded.push({
        field: "section",
        limit: limits.section,
        position: index + 1,
      });
    }
    return { kind: section.kind, text };
  });
  return { impact, sections: orderedSections(sections) };
}

// 分ける案の欄を、上限と照らして、そろえる。超えた欄は `exceeded` に足す。切らない。
function readSplit(
  draft: DesignSplit,
  exceeded: ExceededDesignLimit[],
): DesignSplit {
  const limits = DESIGN_FIELD_LIMITS;
  const { children, noSplitReason } = draft;
  if (children.length > limits.children) {
    exceeded.push({ field: "children", limit: limits.children });
  }
  const read = children.map((child, index): DesignChild => {
    const titleTally: Tally = { truncated: false };
    const title = oneLine(child.title, limits.childTitle, titleTally);
    if (titleTally.truncated) {
      exceeded.push({
        field: "childTitle",
        limit: limits.childTitle,
        position: index + 1,
      });
    }
    const descriptionTally: Tally = { truncated: false };
    const description = clip(
      child.description,
      limits.childDescription,
      descriptionTally,
    );
    if (descriptionTally.truncated) {
      exceeded.push({
        field: "childDescription",
        limit: limits.childDescription,
        position: index + 1,
      });
    }
    // 並びと重なりを、そろえる。同じ割り当てなら、同じ指紋にするため。
    const sections = DESIGN_SECTION_KINDS.filter((kind) =>
      child.sections?.includes(kind),
    );
    return { ...child, title, description, sections };
  });
  const reasonTally: Tally = { truncated: false };
  const reason = oneLine(noSplitReason, limits.noSplitReason, reasonTally);
  if (reasonTally.truncated) {
    exceeded.push({ field: "noSplitReason", limit: limits.noSplitReason });
  }
  return { children: read, noSplitReason: reason };
}

/**
 * 分ける案のサブタスクのうち、組み立てた説明(`childDescription`)が、タスクの説明の上限を超えるものを答える。
 *
 * 欄ごとの上限の内側でも、サブタスクの説明に、受け持つ受け入れ条件を足すと、超えることがある。
 * 超えたままサブタスクを足すと、人がサブタスクの説明を直して保存するときに断られるので、設計を受け取るときに確かめる。
 *
 * @param design 読めた設計。分けない設計なら、答えは空である。
 * @param item 説明に入れる、承認した要件の受け入れ条件。
 * @param limit 組み立てた説明の上限(書記素の数。`DESCRIPTION_MAX_LENGTH`)。`work-item.ts` を読み込むと輪になるので、呼ぶ側が渡す。
 * @returns 超えたサブタスク。`position` は、案の並びの中の何件目か(1から)である。
 */
export function overlongChildItems(
  design: Design,
  item: Pick<ChildDescriptionInput, "acceptanceCriteria">,
  limit: number,
): ExceededDesignLimit[] {
  const children = design.split?.children ?? [];
  return children.flatMap((child, index) =>
    countGraphemes(childDescription({ ...item, child })) > limit
      ? [{ field: "childItemDescription", limit, position: index + 1 }]
      : [],
  );
}

/**
 * 設計を、同じ設計なら同じ文字列になる形にする。内容の指紋(digest)を取る前の文字列である。
 *
 * 欄の順を固定した JSON にする。欄を足したときは、ここに足す。足さないと、その欄の違いが指紋に表れない。
 * 分ける案のない設計は、案の欄を足す前と同じ文字列にする。保存した設計の指紋(`run_designs.digest`)を、読み戻すときに計算し直して照らすため。
 * 影響の範囲と節のない設計も、当てはまる節の欄のないサブタスクも、承認の判断に使うことの欄のない設計も、同じ理由で、その欄を足す前と同じ文字列にする。
 * サブタスクの欄も、節も、順を固定した並びにする。
 *
 * @param design 設計。
 */
export function canonicalDesignText(design: Design): string {
  const base = [
    design.summary,
    design.approach,
    design.files,
    design.openQuestions,
  ];
  const { split, details, decision } = design;
  const added = [
    split && canonicalSplit(split),
    details && [
      details.impact,
      details.sections.map(({ kind, text }) => [kind, text]),
    ],
    decision && canonicalDecision(decision),
  ];
  // 後から足した欄は、持っている欄のうち最後のものまでを並べる。その前の、持たない欄は null にする。
  const last = added.findLastIndex((field) => field !== undefined);
  return JSON.stringify([
    ...base,
    ...added.slice(0, last + 1).map((field) => field ?? null),
  ]);
}

const canonicalDecision = ({
  irreversible,
  personSteps,
  notDoing,
  alternatives,
}: DesignDecision): readonly unknown[] => [
  irreversible,
  personSteps.map(({ at, text }) => [at, text]),
  notDoing,
  alternatives.map(({ option, reason }) => [option, reason]),
];

function canonicalSplit(split: DesignSplit): readonly unknown[] {
  return [
    split.children.map((child) => [
      child.title,
      child.description,
      child.criteria,
      child.order,
      child.dependsOn,
      ...(child.sections === undefined ? [] : [child.sections]),
    ]),
    split.noSplitReason,
  ];
}

/** 実行ごとに記録した設計。設計のセッションが使った金額と時間と、内容の指紋を持つ。 */
export type RunDesign = Design & {
  readonly runId: string;
  /**
   * 今の画面のモックアップの結果。画面を変えない設計と、見本の仕組みより前の設計は、欄を持たない。
   *
   * 見本を書いて見つかった決まっていない点は、`openQuestions` の後ろに足してある。人への見せ方と、門で止める判断と、実装への渡し方を、設計が書いた点と揃えるためである。
   */
  readonly mockup?: MockupSummary;
  /** `mockup` の版。最初の見本は0、直した見本は、その直しの番号である。`mockup` と一緒に持つ。 */
  readonly mockupVersion?: number;
  /**
   * 人が確かめるための要点。人の確認で止まらなかった設計と、まとめられなかった設計と、要点の仕組みより前の設計は、欄を持たない。
   *
   * 指紋には混ぜない。人が承認するのは設計で、要点は、その読み方の1つだからである。
   */
  readonly overview?: DesignOverview;
  /**
   * 設計の内容の指紋。設計の文字列(`canonicalDesignText`)の SHA-256 を、16進で書いた64文字。
   * 画面のモックアップがあれば、設計の指紋と見本の指紋をつないだ文から取り直す。見て承認した見本と、実装に渡す見本を、同じにするためである。
   * 人の承認を、承認した内容に結ぶための値である。同じ設計なら同じ値になり、1文字でも変われば別の値になる。
   */
  readonly digest: string;
  /** 設計のセッションが使った金額(米ドル)。役割の合計である。 */
  readonly costUsd: number;
  /** 設計のセッションの起動に使った時間(ミリ秒)。役割の合計である。 */
  readonly activeMs: number;
  readonly createdAt: Date;
  /** 人が「この設計で進める」を押した時刻。承認していなければ null。 */
  readonly approvedAt: Date | null;
  /** 人が承認したときに見ていた設計の指紋。承認していなければ null。承認は1回だけ書き、書き換えない。 */
  readonly approvedDigest: string | null;
  /** 承認した入口。承認していないか、入口を残す前の承認なら null。 */
  readonly approvedEntry: ApprovalEntry | null;
  /**
   * 人が承認と一緒に答えた、決まっていない点。一緒に承認した要件の点も含む。答えていなければ、欄を持たない。
   *
   * 答えは `openQuestions` の点にも添えてある(`withAnswers`)。人への見せ方と、実装とレビューへの渡し方を揃えるためである。
   */
  readonly answers?: readonly GivenAnswer[];
};

/** 記録する設計。指紋は、保存先が付ける。承認は、記録した後に、人が書く。 */
export type NewRunDesign = Omit<
  RunDesign,
  | "mockup"
  | "mockupVersion"
  | "overview"
  | "digest"
  | "approvedAt"
  | "approvedDigest"
  | "approvedEntry"
  | "answers"
>;
