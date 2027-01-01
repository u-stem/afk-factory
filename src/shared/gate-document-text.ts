import type { Run } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { BLOCKED_BY_LABEL } from "@/shared/blocked-by-label";
import { formatDateTime } from "@/shared/date-format";
import { withoutAnswer } from "@/shared/open-point";
import { decidedAnswers } from "@/shared/question-conditions";

/** 実行の要件。API の実行の `requirements` である。 */
export type RequirementsView = NonNullable<Run["requirements"]>;

/** 実行の設計。API の実行の `design` である。 */
export type DesignView = NonNullable<Run["design"]>;

/**
 * 確認の対象の文書。実装の前に、エージェントが書き、人が確かめて承認する。
 *
 * サーバーの `GateDocument`(src/server/domain/gate-document.ts)と同じ名前である。層の向きで import できないので、同じ値かを、テストで確かめる。
 */
export type GateDocument = "requirements" | "design";

/** 確認の対象の文書の名前の並び。サーバーの `GATE_DOCUMENT_NAMES` と同じ値で、テストが確かめる。 */
export const GATE_DOCUMENT_NAMES = [
  "requirements",
  "design",
] as const satisfies readonly GateDocument[];

/**
 * 文書ごとの処理から、文書に合うものを選んで呼ぶ。
 *
 * サーバーの `byDocument`(src/server/domain/gate-document.ts)と同じ形である。
 * 全部の文書の分を書かないと、型が通らない。文書が増えると、呼び出しの型が通らなくなり、見直せる。
 * 増えた文書が、別の文書の処理へ黙って落ちないため。
 *
 * @param document 文書の名前。
 * @param cases 文書ごとの処理。
 * @returns 選んだ処理の結果。
 */
export function byDocument<Requirements, Design>(
  document: GateDocument,
  cases: {
    readonly requirements: () => Requirements;
    readonly design: () => Design;
  },
): Requirements | Design {
  return cases[document]();
}

/**
 * 文書ごとの言葉。画面の実行の回の行と、`afktory show` の節が、同じ言葉を使う。
 *
 * - `label`: 文書の名前。実行の回の行と、`afktory show` の節の見出し
 * - `heading`: 確認を待つ回の、画面の節の見出し
 * - `approveLabel`: 承認する、画面のボタンの文字
 * - `approvalHint`: 確認を待つタスクに、`afktory show` と、`afktory resume` の断りの文が添える1行。CLI には承認がないので、画面のボタンの名前を伝える
 * - `approvalEffect`: 決まっていない点がある文書の、承認のボタンに添える1行。承認が、文書の勧めを受け入れることになる
 * - `redoLabel`: やり直しの、画面の操作と、ダイアログの題
 * - `redoMark`: やり直しで足された回の見出しに添える、短い印
 * - `redoneLabel`: やり直しを頼んで終えた回の、結果の呼び名
 * - `redoDescription`: やり直しのダイアログの説明。注文に沿って書き直し、承認を待つことを伝える
 * - `waitingText`: 確認を待つ一時停止の文
 * - `redoWaitingText`: やり直しの新しい実行が、始まるのを待つ一時停止の文
 * - `staleMessage`: 見せた文書が、読み直した文書と違うときの、エラーのトーストの文
 * - `redoStale`、`redoWorktreeMissing`、`redoUnaffordable`: やり直しのダイアログに出すエラーの文
 * - `limitText`: 文書の段階で上限に達した実行の、失敗の理由の文。書き始められない上限のときも同じなので、上げれば進むと分かるように、足りないと言う
 * - `noDocumentText`: 文書が書かれなかった実行の、失敗の理由の文
 */
export const GATE_DOCUMENT_TEXTS = {
  requirements: {
    label: "要件",
    heading: "要件の確認",
    approveLabel: "この要件で進める",
    approvalHint: "承認は、画面の「この要件で進める」で行います",
    approvalEffect: "承認すると、勧めのある点はその選択肢で進めます。",
    redoLabel: "要件をやり直す",
    redoMark: "要件の書き直し",
    redoneLabel: "要件をやり直し",
    redoDescription:
      "直してほしい点を書くと、その点を踏まえて要件を書き直します。書き直した要件も、承認するまで実装には進みません。",
    waitingText: "要件の確認を待っています",
    redoWaitingText: "要件の書き直しを待っています",
    staleMessage: "要件が新しくなりました。もう一度確認してください。",
    redoStale: "この要件は、今はやり直せません。画面を読み直しました。",
    redoWorktreeMissing:
      "作業のフォルダが見つからないため、要件を書き直せません。中止してやり直してください。",
    redoUnaffordable:
      "設定の金額か時間の上限が低く、要件を書き直せません。この要件で進めるか、上限（プロダクトが上書きしていれば、プロダクトの設定の上限）を上げてください。",
    limitText: {
      budget_exceeded: "金額の上限が足りず、要件を書けませんでした",
      time_exceeded: "時間の上限が足りず、要件を書けませんでした",
    },
    noDocumentText: "要件をエージェントが書きませんでした",
  },
  design: {
    label: "設計",
    heading: "設計の確認",
    approveLabel: "この設計で進める",
    approvalHint: "承認は、画面の「この設計で進める」で行います",
    approvalEffect: "承認すると、勧めのある点はその選択肢で進めます。",
    redoLabel: "設計をやり直す",
    redoMark: "設計の書き直し",
    redoneLabel: "設計をやり直し",
    redoDescription:
      "直してほしい点を書くと、その点を踏まえて設計を書き直します。書き直した設計も、承認するまで実装には進みません。",
    waitingText: "設計の確認を待っています",
    redoWaitingText: "設計の書き直しを待っています",
    staleMessage: "設計が新しくなりました。もう一度確認してください。",
    redoStale: "この設計は、今はやり直せません。画面を読み直しました。",
    redoWorktreeMissing:
      "作業のフォルダが見つからないため、設計を書き直せません。中止してやり直してください。",
    redoUnaffordable:
      "設定の金額か時間の上限が低く、設計を書き直せません。この設計で進めるか、上限（プロダクトが上書きしていれば、プロダクトの設定の上限）を上げてください。",
    limitText: {
      budget_exceeded: "金額の上限が足りず、設計を書けませんでした",
      time_exceeded: "時間の上限が足りず、設計を書けませんでした",
    },
    noDocumentText: "設計をエージェントが書きませんでした",
  },
} as const satisfies Record<GateDocument, Record<string, unknown>>;

/**
 * 要件と設計の門をまとめた確認の言葉。要件の承認がまだない設計の確認である。
 *
 * - `heading`: 確認を待つ回の、画面の節の見出し
 * - `approvalEffect`: 承認のボタンに、いつも添える1行。1回の承認が、両方を受け入れることを言う。`afktory show` と `afktory resume` の承認の案内も、同じ文を続ける
 * - `openQuestionsEffect`: 決まっていない点があるときに、続けて添える文。引数は、要件と設計の件数である。0件の側は書かない
 */
export const COMBINED_GATE_TEXTS = {
  heading: "要件と設計の確認",
  approvalEffect: "承認すると、要件と設計の両方を承認します。",
  openQuestionsEffect: (requirements: number, design: number): string => {
    const counts = [
      ...(requirements === 0
        ? []
        : [`${GATE_DOCUMENT_TEXTS.requirements.label}${requirements}件`]),
      ...(design === 0
        ? []
        : [`${GATE_DOCUMENT_TEXTS.design.label}${design}件`]),
    ];
    return `決まっていない点（${counts.join("、")}）は、勧めのある点をその選択肢で進めます。`;
  },
} as const;

/**
 * 設計を承認する前に、人に確かめてほしいことの文。承認のボタンの上の1行の、先頭に置く。
 *
 * - `leftMust`: 直されずに残った MUST の反論がある。引数は件数である
 * - `unreadableRefutation`: 反証の記録を読み戻せないので、残った反論があるかを言えない
 * - `hardToUndo`: 設計が「移行と戻し方」の節か、取り返しがつかないことを持つ
 * - `judgedHardToUndo`: 着手の前の判断だけが、戻しにくいとした。設計とは見方が割れているので、節がないことも言う
 * - `unshownMigration`: 設計は「移行と戻し方」の節を持つが、設計の要点が、戻すことに触れていない
 * - `judgedButNotWritten`: 着手の前の判断だけが、戻しにくいとし、設計の要点が、戻すことに触れていない
 */
export const GATE_WARNING_TEXTS = {
  leftMust: (count: number): string =>
    `直していない MUST の反論が${count}件あります。`,
  unreadableRefutation:
    "反証の記録を読み込めず、反論が残っているかを確認できません。",
  hardToUndo: "戻しにくい変更を含みます。",
  judgedHardToUndo:
    "着手の前に、戻しにくい変更と判断しました。設計に「移行と戻し方」の節はありません。",
  unshownMigration:
    "設計に「移行と戻し方」の節があります。全文で確認してください。",
  judgedButNotWritten:
    "着手の前に、戻しにくい変更と判断しましたが、上の要点に、取り返しがつかないことは挙がっていません。全文で確認してください。",
} as const;

/**
 * 文書のやり直しで、人が注文を書く欄の名前。注文を出す回の見出しも、同じ言葉を使う。
 * 人が、文書の直してほしい点を書くので、この名前にする。要件と設計で同じである。
 */
export const GATE_REDO_NOTE_LABEL = "直してほしい点";

/**
 * やり直しの注文の見出し。MCP から送った注文は、利用者が判断を任せたエージェントの文なので、そのことも言う。画面と `afktory show` が、同じ文を使う。
 *
 * @param entry 注文を送った入口。欄を持たない古いサーバーの応答では undefined である。
 * @returns 見出し。
 */
export function redoNoteLabel(
  entry: DesignView["approvedEntry"] | undefined,
): string {
  return entry === "mcp"
    ? `${GATE_REDO_NOTE_LABEL}（MCP から）`
    : GATE_REDO_NOTE_LABEL;
}

/** 画面で選んだ答えを一緒に伝えるときの、答えの並びの見出しと、書かなくてもよくなる注文の欄の名前。 */
export const GATE_REDO_ANSWERS_LABEL = "一緒に伝える答え";
export const GATE_REDO_OPTIONAL_NOTE_LABEL = `${GATE_REDO_NOTE_LABEL}（任意）`;

/** やり直しの、送信のボタンの文字と、送っている間の文字。要件と設計で同じである。 */
export const GATE_REDO_SUBMIT_LABEL = "やり直す";
export const GATE_REDO_PENDING_TEXT = "やり直し中";

/**
 * 設計の確認から、要件をやり直す操作の言葉。
 *
 * 要件を書き直すと、承認した後に、設計も書き直す。直す前の設計は、使わない。
 * - `label`: 「設計の確認」の節の、操作の文字。ダイアログの題は、要件のやり直しの名前(`GATE_DOCUMENT_TEXTS.requirements.redoLabel`)を使う
 * - `description`: ダイアログの説明。設計も書き直すことを伝える
 * - `combinedDescription`: 要件と設計の門をまとめた確認からの、ダイアログの説明。要件の後で止まらないことを伝える
 * - `stale`、`worktreeMissing`: 要件が今と違うときと、作業のフォルダがないときの、エラーの文。設計を見ているので、要件の文書の文とは分ける
 * - `unaffordable`: 設定の金額か時間の上限が、要件と設計を書き直すのに足りないときの、エラーの文
 */
export const REDO_FROM_REQUIREMENTS_TEXTS = {
  label: "要件からやり直す",
  description:
    "直してほしい点を書くと、その点を踏まえて要件を書き直します。要件を承認した後に、設計も書き直します。設計に添えた前の注文は引き継がないので、今も大事な点は、ここにも書いてください。",
  combinedDescription:
    "直してほしい点を書くと、その点を踏まえて要件を書き直し、続けて設計も書き直します。書き直した要件と設計は、まとめて確認します。設計に添えた前の注文は引き継がないので、今も大事な点は、ここにも書いてください。",
  stale: "要件からのやり直しは、今はできません。画面を読み直しました。",
  worktreeMissing:
    "作業のフォルダが見つからないため、要件と設計を書き直せません。中止してやり直してください。",
  unaffordable:
    "設定の金額か時間の上限が低く、要件と設計を書き直せません。この設計で進めるか、上限（プロダクトが上書きしていれば、プロダクトの設定の上限）を上げてください。",
} as const;

/**
 * 設計の確認で、人が答える問いの文字。
 *
 * - `heading`: 問いの並びの見出し
 * - `yours`: 設計の確認の、問いの並びの見出し。設計の要点の中に並ぶので、誰が決めるかも言う
 * - `resting`: 変えなくてよい問いの並びの前の1行。引数は、問いの数と、前に別の問いが並ぶか
 * - `decided`: 承認した設計の回に出す、答えの並びの見出し
 * - `recommended`: 勧める選択肢に添える印
 * - `changed`: 後ろに1行で並べた問いで、答えを替えたものに添える印
 * - `own`: 選択肢を選ばずに、答えを書くこと
 * - `unanswered`: 答えのない問いの、答えの代わりの文
 * - `skipped`: 答えずに承認した問いの、答えの代わりの文
 * - `needsRedo`: 今の設計ではできない選択肢に添える文
 * - `beyondDesign`: 今の設計ではできない選択肢を選んだときの、ボタンの近くの文。引数は、選んだ選択肢と、設計のやり直しを頼めるか
 * - `unansweredEffect`: 答えずに承認すると起きること。引数は、答えのない問いのうち、勧めのある問いと、ない問いの数である。勧めのある問いはその選択肢で進み、ない問いは実装が止まって問うことがある
 */
export const QUESTION_TEXTS = {
  heading: "決めること",
  yours: "あなたが決めること",
  resting: (count: number, follows: boolean): string =>
    `${follows ? "ほか" : ""}${count}件は、変えなければ、次のとおりに進みます。`,
  decided: "決めたこと",
  recommended: "おすすめ",
  changed: "変更",
  own: "ほかの答えを書く",
  unanswered: "回答してください",
  skipped: "未回答",
  needsRedo: "設計のやり直しが必要です",
  beyondDesign: (option: string, redoable: boolean): string =>
    redoable
      ? `「${option}」は、この設計ではできません。設計をやり直すと、選んだ答えも伝わります。`
      : `「${option}」は、この設計ではできません。`,
  unansweredEffect: ({
    recommended,
    open,
  }: {
    readonly recommended: number;
    readonly open: number;
  }): string => {
    if (recommended === 0) {
      return `未回答の点が${open}件あり、実装の途中で止まることがあります。`;
    }
    return open === 0
      ? `未回答の点が${recommended}件あり、おすすめの選択肢で進めます。`
      : `未回答の点が${recommended + open}件あります。${recommended}件はおすすめの選択肢で進め、${open}件は実装の途中で止まることがあります。`;
  },
} as const;

/**
 * 勧めを付けられない点を残して承認すると、起きること。承認のボタンに、続けて添える。
 *
 * @param count 勧めのない点の数。
 */
export function withoutAdviceEffect(count: number): string {
  return `勧めのない点が${count}件あり、実装の途中で止まることがあります。`;
}

/**
 * どの問いにも入っていない、決まっていない点。
 *
 * 承認した文書の点には、後ろに人の答えが添えてあるので(サーバーの `withAnswers`)、除いて比べる。
 *
 * @param points 要件か設計の、決まっていない点。
 * @param questions 設計の要点の問い。
 */
export function pointsOutside(
  points: readonly string[],
  questions: readonly { readonly points: readonly string[] }[],
): readonly string[] {
  const asked = new Set(questions.flatMap((question) => question.points));
  return points.filter((point) => !asked.has(withoutAnswer(point)));
}

/**
 * 説明の要点だけが使う言葉。ほかの節の見出しは、設計の要点と同じ言葉を使う(`DESIGN_OVERVIEW_TEXTS`)。
 *
 * - `before`、`after`: 箱の名前。まとめた要点は、完了した後も出るので、「今」とは言わない
 * - `undecided`: 節の見出し。ここでは答えられないので、設計の要点の「あなたが決めること」とは分ける
 */
export const ITEM_OVERVIEW_TEXTS = {
  before: "作業の前",
  after: "作業の後",
  undecided: "まだ決まっていないこと",
} as const;

/**
 * 設計の要点の言葉。承認する人が読む1ページの、見出しと、図に添える文である。
 *
 * - `irreversible`、`change`、`cautions`、`yourTurn`、`notDoing`、`alternatives`: 節の見出し
 * - `merge`、`mergeEach`: 承認した後に人がすることのうち、どの設計にもある1段。後のものは、サブタスクに分ける設計に使う
 * - `added`: 新しく増えるものの印の、読み上げの語
 * - `you`: 流れの中の、人がする段の、読み上げの語
 * - `allNew`: すべての段が新しい流れの題に添える文。段ごとの印は付けない
 * - `omits`、`omitsFiles`: 図に、全部は載せていないこと
 * - `fileChanges`: ファイルの変え方
 */
export const DESIGN_OVERVIEW_TEXTS = {
  irreversible: "取り返しがつかないこと",
  change: "変わるもの",
  cautions: "知っておくこと",
  yourTurn: "承認した後に、あなたがすること",
  notDoing: "やらないこと",
  alternatives: "採らなかった案",
  merge: "PR を確認して、マージする",
  mergeEach: "サブタスクごとに、PR を確認してマージする",
  added: "追加",
  you: "あなた",
  allNew: "（すべて、新しく入る動きです）",
  omits: "主な場合だけです。ほかは、下の全文にあります。",
  omitsFiles: "ほかに変わるファイルは、下の全文にあります。",
  fileChanges: { added: "追加", changed: "変更", removed: "削除" },
} as const;

// 人がすることの、時期の語。PR のマージを境にする。
const TURN_TIMING_LABELS = {
  before_merge: "マージの前",
  after_merge: "マージの後",
} as const satisfies Record<
  NonNullable<DesignView["decision"]>["personSteps"][number]["at"],
  string
>;

/**
 * 設計のエージェントが決まった欄に書いた、承認の判断に使うことの節。画面の設計の全文と `afktory show` が、同じ順と見出しで出す。
 *
 * 見出しは、設計の要点の節と同じである。要点は、同じことを短くまとめたものだからである。
 *
 * @param decision 設計の、承認の判断に使うこと。欄を足す前の設計は null。
 * @returns 書いてある節。項目のない節は、含めない。
 */
export function decisionSections(
  decision: DesignView["decision"],
): readonly { readonly title: string; readonly items: readonly string[] }[] {
  if (decision === null) return [];
  return [
    {
      title: DESIGN_OVERVIEW_TEXTS.irreversible,
      items: decision.irreversible,
    },
    {
      title: DESIGN_OVERVIEW_TEXTS.yourTurn,
      items: decision.personSteps.map(
        ({ at, text }) => `${TURN_TIMING_LABELS[at]}: ${text}`,
      ),
    },
    { title: DESIGN_OVERVIEW_TEXTS.notDoing, items: decision.notDoing },
    {
      title: DESIGN_OVERVIEW_TEXTS.alternatives,
      items: decision.alternatives.map(
        ({ option, reason }) => `${option}: ${reason}`,
      ),
    },
  ].filter(({ items }) => items.length > 0);
}

/**
 * 設計の要点か、説明の要点の下に畳む、元の全文の行の文字。
 *
 * - `design`: 設計だけを確かめるとき
 * - `combined`: 要件と設計を一緒に確かめるとき
 * - `description`: タスクの説明
 */
export const FULL_TEXT_LABELS = {
  design: "設計の全文",
  combined: "要件と設計の全文",
  description: "説明の全文",
} as const;

/**
 * 文書に添える、承認した事実の文。MCP からの承認は、そのことも言う。画面の実行の回の行と、`afktory show` の節が、同じ文を使う。
 *
 * @param content 実行の要件か設計。
 * @param now 今の時刻。日付を、今年なら年を省いて書くのに使う。
 * @param timeZone 時刻を書く時間帯。省くと、動かしている環境の時間帯。
 * @returns 承認の文(`12月15日 0:20 に承認`、MCP からなら `12月15日 0:20 に MCP から承認`)。承認していなければ undefined。
 */
export function approvedTextOf(
  content: Pick<RequirementsView | DesignView, "approvedAt" | "approvedEntry">,
  now: Date,
  timeZone?: string,
): string | undefined {
  if (content.approvedAt === null) return undefined;
  const at = formatDateTime(new Date(content.approvedAt), now, timeZone);
  return content.approvedEntry === "mcp"
    ? `${at} に MCP から承認`
    : `${at} に承認`;
}

/** 要件の節の見出し。画面の開いた中身と、`afktory show` が、同じ言葉を使う。 */
export const REQUIREMENTS_SECTION_LABELS = {
  summary: "要約",
  acceptanceCriteria: "受け入れ条件",
  constraints: "守る条件",
  outOfScope: DESIGN_OVERVIEW_TEXTS.notDoing,
  openQuestions: "決まっていない点",
} as const;

/** 設計の節の見出し。画面の開いた中身と、`afktory show` が、同じ言葉を使う。 */
export const DESIGN_SECTION_LABELS = {
  summary: "要約",
  approach: "方針",
  impact: "影響の範囲",
  files: "変える見込みのファイル",
  openQuestions: "決まっていない点",
} as const;

type DesignSectionView = NonNullable<DesignView["details"]>["sections"][number];

/**
 * 設計の、当てはまる節の見出し。並びは、画面と `afktory show` に出す順である。
 *
 * サーバーの `DESIGN_SECTIONS`(src/server/domain/design-sections.ts)と同じ並びと呼び名である。層の向きで import できないので、同じ値かを、テストで確かめる。
 */
export const DESIGN_SECTION_TITLES: Readonly<
  Record<DesignSectionView["kind"], string>
> = {
  screen: "画面と出力",
  data: "データ",
  interface: "外部とのつなぎ目",
  flow: "処理の流れ",
  security: "セキュリティ",
  migration: "移行と戻し方",
  operation: "性能と運用",
  test: "テスト",
};

/**
 * 設計が、当てはまらないとした節を、1行にする。考えた上で書かなかったことを、人に見せるための行である。
 *
 * @param sections 設計に書かれた、当てはまる節。
 * @returns 「当てはまらない節: 画面と出力、データ」の形の文。すべての節が当てはまれば undefined。
 */
export function notApplicableSectionsText(
  sections: readonly Pick<DesignSectionView, "kind">[],
): string | undefined {
  const written = new Set<string>(sections.map(({ kind }) => kind));
  const titles = Object.entries(DESIGN_SECTION_TITLES).flatMap(
    ([kind, title]) => (written.has(kind) ? [] : [title]),
  );
  return titles.length === 0
    ? undefined
    : `当てはまらない節: ${titles.join("、")}`;
}

/**
 * 設計の分ける案の言葉。画面の「設計の確認」と実行の回の設計の行と、`afktory show` が、同じ言葉を使う。
 *
 * - `heading`: 分ける案の節の見出し
 * - `prominentHeading`: 設計の要点と並べて出すときの見出し。引数は、サブタスクの件数である
 * - `noSplitReason`: 分けない設計の、理由の節の見出し
 * - `criteria`: 画面でサブタスクを開いたときの、受け持つ受け入れ条件の本文の見出し。サブタスクの説明の見出しと同じ言葉で、テストが確かめる
 * - `approveLabel`: サブタスクに分ける案のある設計の、承認のボタンの文字。押すと、サブタスクを足して、親はサブタスクを待つ
 * - `approvalHint`: サブタスクに分ける案のある設計の確認を待つタスクに、`afktory show` と、`afktory resume` の断りの文が添える1行
 * - `splitEffect`: サブタスクに分ける案を承認すると起きること。引数は、足すサブタスクの件数である
 * - `approvalEffect`: サブタスクに分ける案のある設計の、承認のボタンに添える1行。引数は、足すサブタスクの件数である
 */
export const DESIGN_SPLIT_TEXTS = {
  heading: "分ける案",
  prominentHeading: (count: number): string =>
    `サブタスク${count}件に分けて進める`,
  noSplitReason: "分けない理由",
  criteria: "受け持つ受け入れ条件",
  approveLabel: "分けて進める",
  approvalHint: "承認は、画面の「分けて進める」で行います",
  splitEffect: (count: number): string =>
    `サブタスクを${count}件追加し、このタスクはすべての完了を待ちます。`,
  approvalEffect: (count: number): string =>
    `承認すると、${DESIGN_SPLIT_TEXTS.splitEffect(count)}`,
} as const;

/**
 * 設計が、サブタスクに分ける案を持つかを答える。サブタスクが1件以上あるときだけ、真である。
 *
 * 分けない案(サブタスクが空)と、案の欄のない設計は、偽である。今までどおりに承認して実装へ進む。
 *
 * @param design 設計の分ける案。
 */
export function proposesSplit(design: Pick<DesignView, "split">): boolean {
  return design.split !== null && design.split.children.length > 0;
}

/**
 * 承認のボタンの文字。サブタスクに分ける案のある設計は「分けて進める」で、ほかは文書ごとの文字(`approveLabel`)である。
 *
 * @param gate 確認を待つ文書と、その中身。
 * @returns ボタンの文字。
 */
export function approveLabelOf(
  gate:
    | { readonly document: "requirements" }
    | {
        readonly document: "design";
        readonly content: Pick<DesignView, "split">;
      },
): string {
  return gate.document === "design" && proposesSplit(gate.content)
    ? DESIGN_SPLIT_TEXTS.approveLabel
    : GATE_DOCUMENT_TEXTS[gate.document].approveLabel;
}

/**
 * 確認を待つタスクに、`afktory show` と、`afktory resume` の断りの文が添える1行。サブタスクに分ける案のある設計は、「分けて進める」で承認することを言う。
 *
 * 要件と設計の門をまとめた確認では、1回の承認が両方を受け入れることを、画面の承認のボタンの上の文と同じ言葉で続ける。
 *
 * @param gate 確認を待つ文書と、その中身。
 * @param combined 要件と設計の門をまとめた確認か(`unapprovedRequirementsOf` が要件を返すか)。
 * @returns 1行の文。
 */
export function approvalHintOf(
  gate:
    | { readonly document: "requirements" }
    | {
        readonly document: "design";
        readonly content: Pick<DesignView, "split">;
      },
  combined: boolean,
): string {
  const hint =
    gate.document === "design" && proposesSplit(gate.content)
      ? DESIGN_SPLIT_TEXTS.approvalHint
      : GATE_DOCUMENT_TEXTS[gate.document].approvalHint;
  return combined ? `${hint}。${COMBINED_GATE_TEXTS.approvalEffect}` : hint;
}

// 番号を、小さい順に、重ねずに並べる。
function sortedNumbers(numbers: readonly number[]): number[] {
  return [...new Set(numbers)].toSorted((a, b) => a - b);
}

/**
 * サブタスクが受け持つ受け入れ条件の番号の文。番号は、小さい順に、重ねずに並べる。
 *
 * @param criteria 受け入れ条件の番号。1から数える。
 * @returns 「要件 1、4、5」の形の文。
 */
export function splitCriteriaText(criteria: readonly number[]): string {
  return `要件 ${sortedNumbers(criteria).join("、")}`;
}

/**
 * サブタスクが受け持つ受け入れ条件の、番号と本文。並びは、番号の文(`splitCriteriaText`)と同じである。
 *
 * 本文のない番号は、含めない。番号と本文の対応は、サーバーがサブタスクの説明を作るとき(`childDescription`)と同じで、テストが確かめる。
 * 並びは、同じとは限らない。サーバーは、設計が書いた順のまま並べる。
 *
 * @param criteria 受け入れ条件の番号。1から数える。
 * @param acceptanceCriteria 設計が前提にした要件の、受け入れ条件の本文。1件目が、番号1である。
 * @returns 番号と本文。
 */
export function splitCriteriaItems(
  criteria: readonly number[],
  acceptanceCriteria: readonly string[],
): { readonly number: number; readonly text: string }[] {
  return sortedNumbers(criteria).flatMap((number) => {
    const text = acceptanceCriteria[number - 1];
    return text === undefined ? [] : [{ number, text }];
  });
}

/**
 * 分ける案のサブタスクを止める、前のサブタスクの文。分ける案では、サブタスクはまだタスクでないので、順番で言う。
 *
 * @param dependsOn 止めるサブタスクの順番。
 * @returns 「ブロック元: 1番目、2番目」の形の文。止めるサブタスクがなければ undefined。
 */
export function splitBlockedByText(
  dependsOn: readonly number[],
): string | undefined {
  const orders = sortedNumbers(dependsOn);
  return orders.length === 0
    ? undefined
    : `${BLOCKED_BY_LABEL}: ${orders.map((order) => `${order}番目`).join("、")}`;
}

type SplitChildFacts = Pick<
  NonNullable<DesignView["split"]>["children"][number],
  "criteria" | "dependsOn" | "sections"
>;

/**
 * 分ける案のサブタスクの、題の下の1行。受け持つ受け入れ条件の番号、ブロック元の順番、当てはまる節の名前である。
 *
 * どれも、ファクトリーが確かめた値で、エージェントの文は入らない。
 *
 * @param child 分ける案のサブタスク。当てはまる節の欄を足す前の案は、節を言わない。
 * @returns 「要件 2、3 · ブロック元: 1番目 · 節 データ、テスト」の形の文。
 */
export function splitChildFactsText(child: SplitChildFacts): string {
  const blockedBy = splitBlockedByText(child.dependsOn);
  const sections = child.sections ?? [];
  return [
    splitCriteriaText(child.criteria),
    ...(blockedBy === undefined ? [] : [blockedBy]),
    ...(sections.length === 0
      ? []
      : [
          `節 ${sections.map((kind) => DESIGN_SECTION_TITLES[kind]).join("、")}`,
        ]),
  ].join(" · ");
}

/**
 * 分ける案のサブタスクを、順番の順に並べる。案の並びが順番どおりでなくても、画面と `afktory show` は順番の順に出す。
 *
 * @param split 設計の分ける案。
 * @returns 順番の順のサブタスク。
 */
export function orderedSplitChildren<
  Child extends { readonly order: number },
>(split: { readonly children: readonly Child[] }): Child[] {
  return split.children.toSorted((a, b) => a.order - b.order);
}

/**
 * 文書の文を出せないときの、1行。端末でない出力では、エージェントが書いた文を出さない。
 *
 * @param document 文書の名前。
 * @param number タスクの番号。
 */
export function gateWithheldText(
  document: GateDocument,
  number: number,
): string {
  return `${GATE_DOCUMENT_TEXTS[document].label}は端末でないため表示していません。端末で ${COMMAND_NAME} show ${number} を開いて読んでください`;
}

/**
 * 要件を、名前を付けた1行にする。
 *
 * 言うのは、ファクトリーが数えた件数だけである。要約と受け入れ条件と守る条件とやらないことは、エージェントが書いた文なので、ここに入れない。
 * 決まっていない点がなければ、受け入れ条件の件数だけを言う。
 *
 * @param requirements 要件の、受け入れ条件と決まっていない点。
 */
export function requirementsLine(
  requirements: Pick<RequirementsView, "acceptanceCriteria" | "openQuestions">,
): string {
  const parts = [
    `受け入れ条件${requirements.acceptanceCriteria.length}件`,
    ...(requirements.openQuestions.length === 0
      ? []
      : [`決まっていない点${requirements.openQuestions.length}件`]),
  ];
  return `${GATE_DOCUMENT_TEXTS.requirements.label}: ${parts.join("、")}`;
}

/**
 * 設計を、名前を付けた1行にする。
 *
 * 言うのは、ファクトリーが数えた件数だけである。要約と方針と影響の範囲と節と、ファイルの名前と、分ける案の文は、エージェントが書いた文なので、ここに入れない。
 * サブタスクに分ける案があれば、サブタスクの件数を先に言う。
 * サブタスクに分ける案も、ファイルも、決まっていない点もなければ、設計を記録したことだけを言う。
 *
 * @param design 設計の、ファイルと決まっていない点と、要点と、人が答えた問い。
 */
export function designLine(
  design: Pick<DesignView, "files" | "openQuestions"> & {
    readonly split?: DesignView["split"] | undefined;
    readonly answers?: DesignView["answers"] | undefined;
    readonly overview?: Pick<
      NonNullable<DesignView["overview"]>,
      "questions"
    > | null;
  },
): string {
  // 人が問いに答えて承認した設計では、点の数ではなく、問いの数で言う。同じことを聞く点を、1つの問いにまとめているためである。
  // どの問いにも入らなかった点は、点の数で足す。
  const answers = decidedAnswers(
    design.overview?.questions ?? [],
    design.answers ?? [],
  );
  const decided = answers.filter(({ answer }) => answer !== null).length;
  const asked = answers.length === 0 ? [] : (design.overview?.questions ?? []);
  const open =
    answers.length -
    decided +
    pointsOutside(design.openQuestions, asked).length;
  const parts = [
    ...(design.split != null && design.split.children.length > 0
      ? [`サブタスク${design.split.children.length}件に分ける案`]
      : []),
    ...(design.files.length === 0 ? [] : [`ファイル${design.files.length}件`]),
    ...(decided === 0 ? [] : [`決めたこと${decided}件`]),
    ...(open === 0 ? [] : [`決まっていない点${open}件`]),
  ];
  return `${GATE_DOCUMENT_TEXTS.design.label}: ${parts.length === 0 ? "記録あり" : parts.join("、")}`;
}
