import {
  type AskedQuestion,
  lineOf,
  readQuestion,
} from "@/server/domain/asked-question";
import { type Overview, tidyOverview } from "@/server/domain/overview";

/** 問いに答える意味がある場合。`question` の文の問いで、`option` の文の選択肢を選んだときである。 */
type QuestionCondition = {
  readonly question: string;
  readonly option: string;
};

/** 人が、設計の確認で答える問い。 */
export type OverviewQuestion = AskedQuestion & {
  /** この問いの元の、決まっていない点の文。要件と設計が同じ点を書いていれば、2つ以上になる。 */
  readonly points: readonly string[];
  /** この問いに答える意味がある場合。ほかの問い(`question` は問いの文)で、この選択肢を選んだときである。いつも意味があれば null。 */
  readonly when: QuestionCondition | null;
  /** 選ぶと、設計の書き直しが要る選択肢の番号。1から数える。勧める選択肢は、設計が前提にしているので、含まない。 */
  readonly redoOptions: readonly number[];
};

/** 設計の図解。承認する人が、設計の全文を読まずに判断するための要約である。どの文も、エージェントが書いた、信頼しない文である。 */
export type DesignOverview = Overview & {
  /** 承認すると何が起きるかの結論の1文。結論の仕組みより前の図解では null。 */
  readonly headline: string | null;
  /** 決まっていない点から作った問い。問いの仕組みより前の図解では空。 */
  readonly questions: readonly OverviewQuestion[];
};

/** 問いにさせた、決まっていない点。 */
export type OpenPoints = {
  /** 設計と一緒に承認する要件の点。 */
  readonly requirements: readonly string[];
  /** 設計の点。画面のモックアップが足した点も含む。 */
  readonly design: readonly string[];
};

/** 記録した図解。 */
export type RecordedOverview = DesignOverview & {
  /** 問いにさせた、要件の点。設計の点は後で変わりうるので、どちらの点かを残す(`currentOverview`)。 */
  readonly requirementPoints: readonly string[];
};

/** エージェントが答えた図解。形と長さは確かめてあり、中身はまだ見ていない。 */
export type OverviewDraft = Overview & {
  readonly headline: string;
  readonly questions: readonly (AskedQuestion & {
    /** 元の点の番号。渡した並びの、1から数えた番号である。 */
    readonly points: readonly number[];
    /** 答える意味がある場合。どちらの番号も、1から数える。 */
    readonly when: {
      readonly question: number;
      readonly option: number;
    } | null;
    readonly redoOptions: readonly number[];
  })[];
};

/** 実行ごとに記録した図解。 */
export type RunOverview = {
  readonly runId: string;
  readonly overview: RecordedOverview;
  readonly createdAt: Date;
};

/** 図解に書かせる、問いの数の上限。 */
export const OVERVIEW_QUESTIONS_MAX = 20;

/** 結論の1文の長さ(コードポイントの数)の上限。 */
export const OVERVIEW_HEADLINE_MAX = 60;

/**
 * 図解の、金額と時間の上限と、後の仕事のために実行の残りに取っておく分。設定では変えられない。
 *
 * 実際の設計を測った値(問いも書かせて、0.12〜0.28米ドル、12〜48秒)に、強い effort を選んだときの分を足しても収まるように決めた。
 */
export const OVERVIEW_LIMITS = {
  capUsd: 1,
  capMs: 5 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

// 渡した点のどれにも結ばれない問いと、文が空の問いは undefined。
// `earlier` は、前に並ぶ問いを、答えと同じ位置に並べたもの。落とした問いは undefined である。
function questionOf(
  { points, when, redoOptions, ...draft }: OverviewDraft["questions"][number],
  open: readonly string[],
  earlier: readonly (OverviewQuestion | undefined)[],
): OverviewQuestion | undefined {
  const question = readQuestion(draft);
  const sources = open.filter((_point, index) => points.includes(index + 1));
  if (question === undefined || sources.length === 0) return undefined;
  return {
    ...question,
    points: sources,
    when: conditionOf(when, earlier),
    redoOptions: question.options.flatMap((_option, index) =>
      redoOptions.includes(index + 1) && question.recommended !== index + 1
        ? [index + 1]
        : [],
    ),
  };
}

// 前に並ぶ問いの、ある選択肢を指すときだけ、場合として読む。
// 合わないときは null にして、いつも聞く。要る問いを隠すより、要らない問いを出すほうが、害が小さいためである。
// 後ろの問いを指させないのは、互いに指し合って、どちらも出なくなるのを防ぐためである。
function conditionOf(
  when: OverviewDraft["questions"][number]["when"],
  earlier: readonly (OverviewQuestion | undefined)[],
): QuestionCondition | null {
  if (when === null) return null;
  const asked = earlier[when.question - 1];
  const option = asked?.options[when.option - 1];
  // 保存は、問いを文で指す。同じ文の問いが前にあれば、そちらを指してしまう。
  const named = earlier.find((question) => question?.text === asked?.text);
  return asked === undefined || option === undefined || named !== asked
    ? null
    : { question: asked.text, option };
}

/**
 * エージェントの答えを、図解として読む。
 *
 * 図の部品の読み方は `tidyOverview` にある。
 *
 * @param draft 形と長さを確かめた答え。形が合わなければ undefined。
 * @param open 問いにさせた、決まっていない点。番号は、要件の点、設計の点の順に数える。
 * @returns 図解。今と後の動きか、部品が1つも残らなければ undefined。
 */
export function readOverview(
  draft: OverviewDraft | undefined,
  open: OpenPoints,
): RecordedOverview | undefined {
  if (draft === undefined) return undefined;
  const overview = tidyOverview(draft);
  if (overview === undefined) return undefined;
  const points = [...open.requirements, ...open.design];
  const questions: (OverviewQuestion | undefined)[] = [];
  for (const question of draft.questions) {
    questions.push(questionOf(question, points, questions));
  }
  const headline = lineOf(draft.headline);
  return {
    headline: headline === "" ? null : headline,
    ...overview,
    questions: questions.filter((question) => question !== undefined),
    requirementPoints: open.requirements,
  };
}

/**
 * 記録した図解から、今の設計にない点を除く。
 *
 * 画面のモックアップを直すと、モックアップが足した点は、消えるか、別の文に替わる。図解は描き直さないので、問いだけが残る。
 * 残した問いに答えても、答えを添える点がなく、実装に届かないので、問いごと除く。新しい点は、画面が文のまま見せる。
 *
 * @param overview 記録した図解。
 * @param points 今の設計の、決まっていない点。
 * @returns 今の設計に合う図解。元の点が1つも残らない問いは、持たない。
 */
export function currentOverview(
  { requirementPoints, questions, ...overview }: RecordedOverview,
  points: readonly string[],
): DesignOverview {
  return {
    ...overview,
    questions: questions
      .map((question) => ({
        ...question,
        points: question.points.filter(
          (point) =>
            points.includes(point) || requirementPoints.includes(point),
        ),
      }))
      .filter((question) => question.points.length > 0),
  };
}
