import {
  GATE_DOCUMENT_NAMES,
  type GateDocument,
} from "@/server/domain/gate-document";
import { isOneOf } from "@/server/domain/is-one-of";
import type { RunPhase } from "@/server/domain/run";
import type { WorkItemKind } from "@/server/domain/work-item";

/**
 * 工程の部品。実行が通る工程の1つで、パターンはこれを並べて作る。
 *
 * `phases` は、部品が動く間の実行の段階(`RunPhase`)で、先頭が入るときの段階である。
 * 段階の一覧(`RUN_PHASES`)は、部品とは別に持つ。画面と記録が、段階で実行の位置を示すため。
 *
 * - `prepare`: 複製を最新にして、作業のフォルダと設定と拡張を整える
 * - `requirements`: 読む道具だけの新しいセッションで、変更の要件を決まった形で書かせて記録する。何も書き換えない。失敗したら、実装に進まず、実行が失敗する
 * - `design`: 読む道具だけの新しいセッションで、変更の設計を決まった形で書かせて記録する。何も書き換えない。失敗したら、実装に進まず、実行が失敗する
 * - `implement`: エージェントが、コミットを書く。初期設定の実行では、設定のファイルを書く
 * - `investigate`: エージェントが、コミットを書かずに調べる。何も push しない
 * - `review`: 読む道具だけで PR を読む。方式が動かす方式なら、動かしてよいかを判断し、動かして確かめる
 * - `verify`: ファクトリーが検証のコマンドを流す。通らなければ、エージェントに直させて流し直す(直しの段階を含む)
 * - `pre_pr_review`: PR を作る前に、検証した変更を、新しいセッションでレビューして記録し、見つけた指摘を直す。設定が入っているとき、注意が必要な変更か大きい変更のとき、人が承認した要件の受け入れ条件があるときに働く。PR の段階の中で、PR の文を書かせる前に行う
 * - `publish`: ファクトリーが、PR の文を書かせ、push して、PR を作る
 * - `report`: 道具を渡さずに、結果の文を決まった形で書かせて残す
 *
 * 修正の実行と、入力待ちからの続きの実行は、この並びの一部だけを通る。パターンの並びは、新しく着手する実行のものである。
 */
export const STAGE_PARTS = {
  prepare: { phases: ["preparing"] },
  requirements: { phases: ["defining_requirements"] },
  design: { phases: ["designing"] },
  implement: { phases: ["implementing"] },
  investigate: { phases: ["implementing"] },
  review: { phases: ["implementing", "verifying"] },
  verify: { phases: ["verifying", "fixing"] },
  pre_pr_review: { phases: ["publishing"] },
  publish: { phases: ["publishing"] },
  report: { phases: ["reporting"] },
} as const satisfies Record<
  string,
  { readonly phases: readonly [RunPhase, ...RunPhase[]] }
>;

export type StagePart = keyof typeof STAGE_PARTS;

/**
 * 門。ある工程の部品を終えた後に、人の確認を待つために、実行を一時停止にする所。
 *
 * 門は、パターンのデータである。実行は、工程を終えるたびに、パターンに、その後に門があるかを尋ねる(`gateAfter`)。
 * 人が確かめるのは、その工程が決めたものである。確かめるまで、次の工程には進まない。
 */
export type Gate = {
  /** この部品を終えた後に、止まる。パターンの並びの部品で、最後の部品ではない(テストが確かめる)。 */
  readonly after: StagePart;
  /** 人が確かめる文書。止まったときの一時停止の理由は、この文書が決める(`GATE_DOCUMENTS`)。 */
  readonly document: GateDocument;
};

type PatternDefinition = {
  /** 工程の部品を、通る順に並べたもの。 */
  readonly stages: readonly StagePart[];
  /** 人の確認を待つ門。なければ空。 */
  readonly gates: readonly Gate[];
};

/**
 * パターン。工程の部品の並びを決める。
 *
 * タスクの種別が選ぶのは、パターンの既定である(`defaultPatternOf`)。種別とパターンは、別の概念である。
 * 種別はブランチの名前の区切りなど、変更の性質を表す。パターンは、実行が通る工程を表す。
 * タスクは、種別が選べるパターンの中から、別のパターンを選べる(`patternChoicesOf`)。
 *
 * - `implementation`: 実装して、検証し、PR を作る。実装の流れの既定
 * - `design_first`: 実装の前に、設計を書かせて記録する。実装の流れのタスクだけが選べる
 * - `requirements_first`: 実装の前に、要件を書かせて記録する。実装の流れのタスクだけが選べる
 * - `requirements_design_first`: 実装の前に、要件を書かせ、人が承認した後に、設計を書かせる。実装の流れのタスクだけが選べる
 * - `setup`、`investigation`、`review`: それぞれの流れの、ただ1つのパターン
 *
 * パターンを足したときは、ここに並びを足す。
 * 並びのない鍵を足せないので、並びを決めずにパターンを足すと、型の検査が断る。
 */
export const FLOW_PATTERNS = {
  implementation: {
    stages: ["prepare", "implement", "verify", "pre_pr_review", "publish"],
    gates: [],
  },
  design_first: {
    stages: [
      "prepare",
      "design",
      "implement",
      "verify",
      "pre_pr_review",
      "publish",
    ],
    // 設計を書いた後に、人が設計を確かめるまで、実装に進まない。
    gates: [{ after: "design", document: "design" }],
  },
  requirements_first: {
    stages: [
      "prepare",
      "requirements",
      "implement",
      "verify",
      "pre_pr_review",
      "publish",
    ],
    // 要件を書いた後に、人が要件を確かめるまで、実装に進まない。
    gates: [{ after: "requirements", document: "requirements" }],
  },
  requirements_design_first: {
    stages: [
      "prepare",
      "requirements",
      "design",
      "implement",
      "verify",
      "pre_pr_review",
      "publish",
    ],
    // 文書ごとに、書いた後で、人が確かめるまで、次の工程に進まない。設計は、人が承認した要件を読んで書く。
    gates: [
      { after: "requirements", document: "requirements" },
      { after: "design", document: "design" },
    ],
  },
  setup: {
    stages: ["prepare", "implement", "verify", "publish"],
    gates: [],
  },
  investigation: {
    stages: ["prepare", "investigate", "report"],
    gates: [],
  },
  review: {
    stages: ["prepare", "review", "report"],
    gates: [],
  },
} as const satisfies Record<string, PatternDefinition>;

export type FlowPattern = keyof typeof FLOW_PATTERNS;

/** パターンの名前の並び。外へ出す値の形(列挙)に使う。`FLOW_PATTERNS` の鍵と同じで、テストが確かめる。 */
export const FLOW_PATTERN_NAMES = [
  "implementation",
  "requirements_first",
  "design_first",
  "requirements_design_first",
  "setup",
  "investigation",
  "review",
] as const satisfies readonly FlowPattern[];

// 実装の流れの種別が選べるパターン。先頭が、既定である。
const IMPLEMENTATION_CHOICES = [
  "implementation",
  "requirements_first",
  "design_first",
  "requirements_design_first",
] as const;

// 種別ごとの、選べるパターン。先頭が、既定のパターンである。
// 種別を足したときは、ここに足さないと、型の検査が断る。流れをまたぐ種別の変更は断る(`crossesFlowBoundary`)ので、選べるパターンは、流れの中で決まる。
const PATTERN_CHOICES_OF_KIND = {
  feature: IMPLEMENTATION_CHOICES,
  bug: IMPLEMENTATION_CHOICES,
  chore: IMPLEMENTATION_CHOICES,
  setup: ["setup"],
  investigation: ["investigation"],
  review: ["review"],
} as const satisfies Record<
  WorkItemKind,
  readonly [FlowPattern, ...FlowPattern[]]
>;

/**
 * 種別が、既定で使うパターンを答える。
 *
 * @param kind タスクの種別。
 */
export function defaultPatternOf(kind: WorkItemKind): FlowPattern {
  return PATTERN_CHOICES_OF_KIND[kind][0];
}

/**
 * 種別のタスクが選べるパターンを、既定を先頭にして答える。
 *
 * 選べるパターンが1つだけの種別は、パターンを選ぶ入口を持たない。
 *
 * @param kind タスクの種別。
 */
export function patternChoicesOf(kind: WorkItemKind): readonly FlowPattern[] {
  return PATTERN_CHOICES_OF_KIND[kind];
}

/**
 * 値が `FlowPattern` かを答える。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isFlowPattern(value: string): value is FlowPattern {
  return isOneOf(FLOW_PATTERN_NAMES, value);
}

/**
 * パターンを選んだもの。
 *
 * - `human`: 人。画面か CLI で、パターンを選んだ(既定のパターンを選んだときも含む)
 * - `factory`: ファクトリー。着手の前に、タスクの文から、パターンを決めた
 *
 * 選んだものがなければ null で、パターンは誰も選んでいない。
 */
export const PATTERN_CHOOSERS = ["human", "factory"] as const;

export type PatternChooser = (typeof PATTERN_CHOOSERS)[number];

/**
 * 値が `PatternChooser` かを答える。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isPatternChooser(value: string): value is PatternChooser {
  return isOneOf(PATTERN_CHOOSERS, value);
}

/**
 * パターンの門を、設計の後の1つにまとめるかを答える。
 *
 * ファクトリーが、門を2つ持つパターンを選んだときだけ、まとめる。ファクトリーが選んだだけのタスクに、人の承認が2回要らないようにするため。
 * 人が選んだパターン(と、誰も選んでいないパターン)は、まとめない。人が、自分で文書ごとに確かめたいと選んだため。
 *
 * @param pattern 実行のパターン(`patternOfRun`)。
 * @param chooser タスクの、パターンを選んだもの。作業を始めた後は変わらない(`locksPattern`)。
 */
export function combinesGates(
  pattern: FlowPattern,
  chooser: PatternChooser | null,
): boolean {
  return chooser === "factory" && FLOW_PATTERNS[pattern].gates.length > 1;
}

/** 門をまとめたパターンで、設計の後に、人に見せる必要があるかを決めること。 */
export type GateReviewNeeds = {
  /** 設計が、サブタスクに分ける案を持つ。 */
  readonly splits: boolean;
  /** 要件か設計に、決まっていない点がある。 */
  readonly openQuestions: boolean;
  /** ファクトリーが、間違えると戻しにくい変更と判断したか、設計に「移行と戻し方」の節か、取り返しがつかないことがある(`saysHardToUndo`)。 */
  readonly hardToUndo: boolean;
  /** 設計への MUST の反論が、直されずに残った(`leavesMust`)。 */
  readonly leftObjections: boolean;
  /** この流れで、人が要件か設計をやり直させた。注文を付けた結果を、人に見せる。 */
  readonly redone: boolean;
};

/**
 * 文書を書いた後に、人の承認を待って止まるかを答える。どの門で止まるかは、この関数だけで決める。
 *
 * 門をまとめないパターン(`combinesGates`)は、パターンが門を持つ所で、いつも止まる。
 * まとめたパターンは、最後の門だけで、見るべきことがあるときに止まる。
 * 前の門では止まらず、同じ実行が次の文書へ進む。
 *
 * @param input 実行のパターンと、タスクのパターンを選んだものと、書いた文書と、見るべきこと。
 */
export function holdsAtGate(input: {
  readonly pattern: FlowPattern;
  readonly chooser: PatternChooser | null;
  readonly document: GateDocument;
  readonly needs: GateReviewNeeds;
}): boolean {
  const { pattern, chooser, document, needs } = input;
  if (gateAfter(pattern, document) === undefined) return false;
  if (!combinesGates(pattern, chooser)) return true;
  const gates: readonly Gate[] = FLOW_PATTERNS[pattern].gates;
  return (
    gates.at(-1)?.document === document && Object.values(needs).some(Boolean)
  );
}

/**
 * タスクが使うパターンを答える。実行の工程を分ける所は、種別でなく、この答えを漏れなく分ける。
 *
 * 人が選んだパターンがあればそれを、なければ種別の既定のパターンを使う。
 *
 * @param item タスクの種別と、人が選んだパターン。選んでいなければ null か省く。
 */
export function patternOf(item: {
  readonly kind: WorkItemKind;
  readonly pattern?: FlowPattern | null | undefined;
}): FlowPattern {
  return item.pattern ?? defaultPatternOf(item.kind);
}

/**
 * 実行が使うパターンを答える。実行の工程は、タスクの今のパターンでなく、この答えで決める。
 *
 * 実行は、始めたときに決めたパターンを持つ。タスクのパターンは、実行の間に選び直せるためである。
 * 実行がパターンを持たなければ(この記録を足す前の実行)、種別の既定のパターンを使う。
 *
 * @param run 実行の、始めたときに決めたパターン。持たなければ null か省く。
 * @param kind タスクの種別。
 */
export function patternOfRun(
  run: { readonly pattern?: FlowPattern | null | undefined },
  kind: WorkItemKind,
): FlowPattern {
  return patternOf({ kind, pattern: run.pattern });
}

/**
 * パターンが、工程の部品を持つかを答える。
 *
 * @param pattern パターン。
 * @param part 工程の部品。
 */
export function patternHasStage(
  pattern: FlowPattern,
  part: StagePart,
): boolean {
  return FLOW_PATTERNS[pattern].stages.some((stage) => stage === part);
}

/**
 * パターンが、工程の部品を終えた後に、人の確認を待つ門を持つかを答える。
 *
 * 実行は、部品を終えるたびに、これを呼ぶ。門があれば、人が確かめるまで、次の部品に進まない。
 *
 * @param pattern 実行のパターン(`patternOfRun`)。
 * @param stage 終えた工程の部品。
 * @returns 門。なければ undefined。
 */
export function gateAfter(
  pattern: FlowPattern,
  stage: StagePart,
): Gate | undefined {
  const gates: readonly Gate[] = FLOW_PATTERNS[pattern].gates;
  return gates.find((gate) => gate.after === stage);
}

/**
 * パターンが、人の確認を待つ門を持つかを答える。
 *
 * @param pattern パターン。
 */
export function hasGate(pattern: FlowPattern): boolean {
  return FLOW_PATTERNS[pattern].gates.length > 0;
}

/**
 * パターンを替えると、人の確認を待つ門がなくなるかを答える。門は、確かめる文書で見分ける。
 *
 * @param from 今のパターン。
 * @param to 替えた後のパターン。
 * @returns `from` の門のどれかが、`to` にないときは true。
 */
export function losesGate(from: FlowPattern, to: FlowPattern): boolean {
  const gates: readonly Gate[] = FLOW_PATTERNS[from].gates;
  return gates.some(({ document }) => !waitsFor(to, document));
}

// パターンが、文書の門を持つか。
function waitsFor(pattern: FlowPattern, document: GateDocument): boolean {
  const gates: readonly Gate[] = FLOW_PATTERNS[pattern].gates;
  return gates.some((gate) => gate.document === document);
}

/**
 * パターンが書く文書のうち、ある文書から後ろを、通る順に答える。その文書を含む。
 *
 * 文書のやり直しは、その文書と、パターンでその後の文書を書き直す。文書の門で止まった実行は、その文書の門と、その後の文書の門のどちらでも、その文書のやり直しを頼まれうる。
 * パターンがその文書を持たなければ、空である。
 *
 * @param pattern 実行のパターン(`patternOfRun`)。
 * @param document 起点の文書。
 */
export function documentsFrom(
  pattern: FlowPattern,
  document: GateDocument,
): readonly GateDocument[] {
  const documents = documentsOf(pattern);
  const from = documents.indexOf(document);
  return from < 0 ? [] : documents.slice(from);
}

/**
 * パターンが、人の確認を待つ文書(要件と設計)を書く部品を、通る順に答える。
 *
 * 実行は、実装の前に、この順に文書を書かせる。持たなければ空である。
 *
 * @param pattern 実行のパターン(`patternOfRun`)。
 */
export function documentsOf(pattern: FlowPattern): readonly GateDocument[] {
  const stages: readonly StagePart[] = FLOW_PATTERNS[pattern].stages;
  return stages.flatMap((stage) =>
    GATE_DOCUMENT_NAMES.filter((document) => document === stage),
  );
}
