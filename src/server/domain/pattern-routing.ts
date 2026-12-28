import type { FlowPattern } from "@/server/domain/flow-pattern";
import {
  DOCUMENT_LIMITS,
  documentCap,
  limitsWhileWriting,
} from "@/server/domain/gate-document";
import {
  DEFAULT_WORK_ITEM_KIND,
  locksPattern,
  routesPattern,
  type WorkItem,
  type WorkItemKind,
} from "@/server/domain/work-item";

/**
 * ファクトリーが、着手の前にタスクの文から選んでよいパターン。
 *
 * 実装の流れのタスクが選べるパターン(`patternChoicesOf`)の一部である。
 * 設計だけを足すパターン(`design_first`)は、間違えると戻しにくい変更にだけ選ぶ。分けるには要件が要るので、サブタスクに分ける案は出せない。
 */
export const ROUTED_PATTERNS = [
  "implementation",
  "requirements_first",
  "design_first",
  "requirements_design_first",
] as const satisfies readonly FlowPattern[];

export type RoutedPattern = (typeof ROUTED_PATTERNS)[number];

/**
 * タスクの文について、エージェントが答える4つの所見。
 *
 * `openDecisions` と `unclearDoneCondition` は、登録の前の確かめの基準(`READINESS_CRITERIA`)と同じ文で答える。同じ文について、2つの判断が食い違わないため。
 */
export type PatternFindings = {
  /** 文が、結果を変える決めごとを開いたままにしていて、まともな既定がない。「決めること」の節に、決まっていない点がある場合も含む。 */
  readonly openDecisions: boolean;
  /** 何ができれば終わりかを、文から推測できない。 */
  readonly unclearDoneCondition: boolean;
  /** 文だけから、1つの PR では大きくなりすぎると読める。 */
  readonly largeChange: boolean;
  /** 間違えると戻しにくい変更である。データを失う、権限が変わる、外との互換が崩れる、のどれかに当たる。 */
  readonly hardToUndo: boolean;
};

/**
 * 要件と設計の両方を書く流れを、タスクの実行の上限で書き始められるかを答える。
 *
 * 実行を始めるときの確かめ(`assertDocumentAffordable`)と、同じ決まりで見る。
 * 書き始められないパターンを選ぶと、実行は必ず金額か時間の上限の失敗になる。
 */
function affordsBothDocuments(limits: {
  readonly budgetUsd: number;
  readonly timeLimitMinutes: number;
}): boolean {
  // 払えるかは予備だけで決まり、工程の上限を変えても変わらない。
  const written = limitsWhileWriting(
    "requirements",
    ["design"],
    DOCUMENT_LIMITS.requirements,
  );
  const cap = documentCap(written, {
    spent: { costUsd: 0, activeMs: 0 },
    left: {
      budgetUsd: limits.budgetUsd,
      timeMs: limits.timeLimitMinutes * 60_000,
    },
  });
  return cap.kind === "cap";
}

/**
 * 所見から、タスクが通るパターンを決める。
 *
 * 大きくなりそうなら、ほかの所見によらず、要件と設計を書くパターンを選ぶ。サブタスクに分ける案を出せるのは、この流れだけのため。
 * ただし、タスクの実行の上限が、要件と設計の予備を払えないときは、大きくないものとして選ぶ。
 * 戻しにくい変更は、小さくても、必ず設計を通す。決まっていない点か、終わりの不明もあれば、要件も書く。両方を払えなければ、設計だけにする。決まっていない点は、設計にも残り、人が承認のときに見るため。
 * 設計だけも払えない上限でも、設計を通すパターンを選ぶ。実行は上限の失敗になるが、人が見ないまま実装に進むより、止まるほうがよいため。
 * どちらでもないときは、ほかの所見があれば、人が要件を承認してから実装するパターンを選ぶ。
 * どれもなければ、実装から始める既定のパターンを選ぶ。
 *
 * @param findings エージェントの所見。
 * @param limits タスクの実行に効く上限(プロダクトの上書きを重ねた値)。
 * @returns 選ぶパターン。
 */
export function routeOf(
  findings: PatternFindings,
  limits: {
    readonly budgetUsd: number;
    readonly timeLimitMinutes: number;
  },
): RoutedPattern {
  const unsettled = findings.openDecisions || findings.unclearDoneCondition;
  const needsBoth = findings.largeChange || (findings.hardToUndo && unsettled);
  if (needsBoth && affordsBothDocuments(limits)) {
    return "requirements_design_first";
  }
  if (findings.hardToUndo) return "design_first";
  return unsettled ? "requirements_first" : "implementation";
}

/**
 * 判断の後の、タスクの種別を答える。
 *
 * 文が不具合の報告なら、既定の種別のタスクを、不具合にする。原因のタスクに結べるのは、種別が不具合のタスクだけのため。
 * 足した後に一度でも更新したタスクの種別は、変えない。人が決めた種別を、上書きしないため。
 * 種別を決めた人の記録は持たないので、更新日時で見分ける。種別でない所を更新したタスクも、変えない側に倒す。
 * 変えるのは、Issue から足したタスクだけである。Issue の種別は、ファクトリーがラベルから決めた値のため。
 * ほかの入口では、足した人が種別を選んだのか、省いて既定になったのかを、記録から見分けられないので、変えない。
 *
 * @param item 判断のために読んだタスクの、入口と、種別と、足した日時と、更新日時。
 * @param defectReport 文が不具合の報告か。エージェントの答えである。
 */
export function judgedKindOf(
  item: Pick<WorkItem, "source" | "kind" | "createdAt" | "updatedAt">,
  defectReport: boolean,
): WorkItemKind {
  const untouched = item.updatedAt.getTime() === item.createdAt.getTime();
  return defectReport &&
    item.source === "github_issue" &&
    untouched &&
    item.kind === DEFAULT_WORK_ITEM_KIND
    ? "bug"
    : item.kind;
}

/**
 * パターンを選ぶ判断(`ROUTED_SOURCES` のタスクを、着手の前に読む判断)の限り。
 *
 * 1回の判断が使える金額と時間は、実行の上限とは別に、ここで決める。設定にはしない。
 * 登録の前の確かめ(`READINESS_LIMITS`)と同じ値である。`reasonLength` は、エージェントが書く理由の文の長さで、`--json-schema` の形にも同じ値を書く。
 */
export const PATTERN_ROUTING_LIMITS = {
  /** 1回の判断が使える金額(米ドル)。 */
  budgetUsd: 0.5,
  /** 1回の判断が使える時間(ミリ秒)。 */
  timeoutMs: 90_000,
  /** エージェントが書く理由の文の長さの上限(文字数)。 */
  reasonLength: 200,
} as const;

/**
 * タスクが、着手の前に、ファクトリーによるパターンの判断を待っているかを答える。
 *
 * 次のすべてに当たるときだけ、真である。
 * - ファクトリーにパターンを選ばせられるタスクである(`routesPattern`)
 * - 状態が、着手待ちである
 * - パターンを、誰も選んでいない(パターンも、選んだものも null である)
 * - 今の文について、まだ判断を試みていない(`patternJudgedAt` が `updatedAt` と違う)
 *
 * 判断の印(`patternJudgedAt`)は、試みた時点の `updatedAt` を写す。文が変わると `updatedAt` が進み、印と食い違うので、また真になる。
 *
 * @param item タスクの入口、種別、状態、パターンと、その選び手と、判断の印と、更新日時。
 */
export function needsPatternJudgement(
  item: Pick<
    WorkItem,
    | "source"
    | "splitChild"
    | "kind"
    | "status"
    | "pattern"
    | "patternChosenBy"
    | "patternJudgedAt"
    | "updatedAt"
  >,
): boolean {
  return item.status === "todo" && lacksPatternJudgement(item);
}

/**
 * タスクが、まだ始まっておらず、ファクトリーによるパターンの判断を待っているかを答える。
 *
 * `needsPatternJudgement` から、状態が着手待ちであることの条件を外し、始まった後ではないこと(`locksPattern`)に替えたもの。
 * 保留、失敗、中止のタスクも、着手待ちに戻れば判断されるので、待っているものとして数える。
 * 画面が、ファクトリーに任せる欄を入れた状態で開くかを決めるのに使う。
 *
 * @param item タスクの入口、種別、状態、続きのある中止か、パターンと、その選び手と、判断の印と、更新日時。
 */
export function patternJudgementPending(
  item: Pick<
    WorkItem,
    | "source"
    | "splitChild"
    | "kind"
    | "status"
    | "pattern"
    | "patternChosenBy"
    | "patternJudgedAt"
    | "updatedAt"
  > & { readonly canceledMidRun: boolean },
): boolean {
  return !locksPattern(item) && lacksPatternJudgement(item);
}

/** 状態を問わず、パターンを誰も選んでおらず、今の文について判断を試みていない。 */
function lacksPatternJudgement(
  item: Pick<
    WorkItem,
    | "source"
    | "splitChild"
    | "kind"
    | "pattern"
    | "patternChosenBy"
    | "patternJudgedAt"
    | "updatedAt"
  >,
): boolean {
  return (
    routesPattern(item) &&
    (item.pattern ?? null) === null &&
    (item.patternChosenBy ?? null) === null &&
    item.patternJudgedAt?.getTime() !== item.updatedAt.getTime()
  );
}

/**
 * タスクを更新した後に書く、判断を試みた印を決める。
 *
 * 更新は、タイトルと説明が同じでも、種別、プロダクト、リポジトリ、原因のタスク、開始日時、「録画を残す」を変えると、更新日時を進める。
 * 更新日時が進むと、印が文と食い違い、同じ文が、もう一度判断される。判断し直してよい場合は、docs/factory/pipeline.md の「着手の前のパターンの判断」にあり、文を変えない更新は入らない。
 * そのため、文を変えず、印が更新の前の更新日時に合っていたときは、印を新しい更新日時に移す。
 *
 * MCP の入口の更新は、判断を起こさない。つないだモデルが、文を書き換えて、判断の金額を何度も使わせたり、自分の工程を選んだりできないようにするため。
 * どの印を書くかは、`markAfterMcpUpdate` が決める。
 *
 * @param input `current` は更新の前の値、`next` は更新の後の値(`applyWorkItemChanges` の答えと、追加元と状態)、`entry` は更新を求めた入口、`updatedAt` は新しい更新日時。
 * @returns 書く印。印を書かないなら null。
 */
export function patternMarkAfterUpdate(input: {
  readonly current: Pick<
    WorkItem,
    "title" | "description" | "updatedAt" | "patternJudgedAt"
  >;
  readonly next: Pick<
    WorkItem,
    | "source"
    | "splitChild"
    | "kind"
    | "status"
    | "title"
    | "description"
    | "pattern"
    | "patternChosenBy"
    | "patternJudgedAt"
  >;
  readonly entry: "human" | "mcp";
  readonly updatedAt: Date;
}): Date | null {
  const { current, next, entry, updatedAt } = input;
  const mark = next.patternJudgedAt ?? null;
  const textSame =
    next.title === current.title && next.description === current.description;
  const markedForNow =
    mark !== null && mark.getTime() === current.updatedAt.getTime();
  if (textSame && markedForNow) return updatedAt;
  return entry === "mcp"
    ? markAfterMcpUpdate({ next, mark, markedForNow, updatedAt })
    : mark;
}

// MCP の入口の更新の後に書く印。更新が、新しい判断を起こさないようにする。
// 書くのは、判断するタスク(`routesPattern`)で、誰もパターンを選んでいないときだけである。ほかのタスクは、印によらず判断されない。
// 更新の前の文について判断を試みた後なら、どの入口のタスクでも、印を新しい更新日時に移す。着手待ちでなくても移す。移さないと、保留の解除か、MCP の入口のやり直しで着手待ちに戻ったときに、もう一度判断されるため。
// 着手待ちの Issue のタスクは、更新の前の文をまだ判断していなくても、新しい印を書く。そのタスクは、既定のパターンで着手する。
// それ以外で、更新の前の文をまだ判断していなければ、印を変えない。足したときの1回の判断と、人が文を直した後の判断し直しを、更新で飛ばせないようにするため。
// 判断の途中の更新も、印を移す。途中の判断の答えは、移した先の版に書かれる。ただし、Issue のタスクで、文を変えた更新のときは、答えは捨てられる(`route-work-item-patterns.ts` の `judgedVersionOf`)。
function markAfterMcpUpdate(input: {
  readonly next: Parameters<typeof patternMarkAfterUpdate>[0]["next"];
  readonly mark: Date | null;
  readonly markedForNow: boolean;
  readonly updatedAt: Date;
}): Date | null {
  const { next, mark, markedForNow, updatedAt } = input;
  const unmarked = { ...next, patternJudgedAt: null, updatedAt };
  const settles =
    (markedForNow ||
      (next.source === "github_issue" && next.status === "todo")) &&
    lacksPatternJudgement(unmarked);
  return settles ? updatedAt : mark;
}
