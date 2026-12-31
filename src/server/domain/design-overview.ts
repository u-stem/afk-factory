import {
  type AskedQuestion,
  readQuestion,
} from "@/server/domain/asked-question";
import { type Overview, tidyOverview } from "@/server/domain/overview";

/** 人が、設計の確認で答える問い。 */
export type OverviewQuestion = AskedQuestion & {
  /** この問いの元の、決まっていない点の文。要件と設計が同じ点を書いていれば、2つ以上になる。 */
  readonly points: readonly string[];
};

/** 設計の図解。承認する人が、設計の全文を読まずに判断するための要約である。どの文も、エージェントが書いた、信頼しない文である。 */
export type DesignOverview = Overview & {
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
  readonly questions: readonly (AskedQuestion & {
    /** 元の点の番号。渡した並びの、1から数えた番号である。 */
    readonly points: readonly number[];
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

/**
 * 図解の、金額と時間の上限と、後の仕事のために実行の残りに取っておく分。設定では変えられない。
 *
 * 実際の設計を測った値(問いも書かせて、0.14〜0.25米ドル、14〜37秒)に、強い effort を選んだときの分を足しても収まるように決めた。
 */
export const OVERVIEW_LIMITS = {
  capUsd: 1,
  capMs: 5 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

// 渡した点のどれにも結ばれない問いと、文が空の問いは undefined。
function questionOf(
  { points, ...draft }: OverviewDraft["questions"][number],
  open: readonly string[],
): OverviewQuestion | undefined {
  const question = readQuestion(draft);
  const sources = open.filter((_point, index) => points.includes(index + 1));
  return question === undefined || sources.length === 0
    ? undefined
    : { ...question, points: sources };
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
  return {
    ...overview,
    questions: draft.questions
      .map((question) => questionOf(question, points))
      .filter((question) => question !== undefined),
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
