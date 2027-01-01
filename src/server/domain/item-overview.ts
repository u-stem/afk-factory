import { plainLineOf, plainLinesOf } from "@/server/domain/asked-question";
import {
  FIGURE_SIZES,
  type FlowFigure,
  readFigure,
  type TableFigure,
  tidyFlow,
  tidyTable,
} from "@/server/domain/overview-figure";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * 要点を作る説明の、短いほうの長さ(コードポイントの数)。
 *
 * これより短い説明は、そのまま読むほうが早い。
 */
export const ITEM_OVERVIEW_MIN_LENGTH = 1000;

/**
 * タスクの要点。説明の全文を読まずに、何のための、どんな作業かをつかむための1ページである。
 *
 * 欄は、上から読まれる順に並べる。書くことがない欄は、null か空である。どの文も、エージェントが書いた、信頼しない文である。
 */
export type ItemOverview = {
  /** 作業の前に、困っていること。 */
  readonly before: string;
  /** 作業の後のこと。 */
  readonly after: string;
  /** ほかに変わること。 */
  readonly changes: readonly string[];
  /** 作業の後の、動きか扱いの図。文で足りれば null。 */
  readonly figure: FlowFigure | TableFigure | null;
  /** 知っておくこと。危険、費用、確かめていない前提など。 */
  readonly cautions: readonly string[];
  /** まだ決まっていないこと。 */
  readonly undecided: readonly string[];
  /** 期待されそうなのに、この作業がしないこと。 */
  readonly notDoing: readonly string[];
};

/**
 * 要点の、件数と、書かせる文の長さ(コードポイントの数)の上限。
 *
 * 長い文を許すと、説明の全文と同じ読みにくさに戻るので、短くさせる。受け取る長さは、これより緩い(`overview-figure-format.ts` の `line`)。
 */
export const ITEM_OVERVIEW_SIZES = {
  /** 作業の前と、作業の後。 */
  change: 60,
  changes: 3,
  cautions: 3,
  undecided: 4,
  notDoing: 2,
  /** 変わること、決まっていないこと、しないことの1文。 */
  item: 50,
  /** 知っておくことの1文。 */
  warning: 60,
  ...FIGURE_SIZES,
} as const;

/**
 * タスクの要点を作る起動の、金額と時間の上限。設定では変えられない。
 *
 * 実際の説明を測った値(0.03〜0.10米ドル、4〜16秒)に、強い effort を選んだときの分を足しても収まるように決めた。
 */
export const ITEM_OVERVIEW_LIMITS = {
  budgetUsd: 0.5,
  timeoutMs: 2 * 60_000,
} as const;

/**
 * 要点を作るタスクか。説明が長く、画面が説明を見せるタスクだけに作る。
 *
 * レビューのタスクは説明が空で、監査のタスクの説明は、ファクトリーが書いた、エージェントへの頼みである。
 * 画面は、どちらの説明も見せない(`src/shared/work-item-description.ts` の `hasDescription`)。
 *
 * @param item タスク。
 */
export function wantsItemOverview({
  kind,
  source,
  description,
}: Pick<WorkItem, "kind" | "source" | "description">): boolean {
  return (
    kind !== "review" &&
    source !== "audit" &&
    Array.from(description).length >= ITEM_OVERVIEW_MIN_LENGTH
  );
}

/**
 * エージェントの答えを、タスクの要点として読む。
 *
 * どの欄も1行にし、空の欄は、その項目ごと落とす。残した要点は、保存した後に、いつも頼んだ形のまま読み戻せる。
 *
 * @param draft 形と長さを確かめた答え。形が合わなければ undefined。
 * @returns 要点。作業の前か後の文が空なら undefined。
 */
export function readItemOverview(
  draft: ItemOverview | undefined,
): ItemOverview | undefined {
  if (draft === undefined) return undefined;
  const before = plainLineOf(draft.before);
  const after = plainLineOf(draft.after);
  if (before === "" || after === "") return undefined;
  return {
    before,
    after,
    changes: plainLinesOf(draft.changes),
    figure: readFigure(draft.figure, (figure) =>
      figure.kind === "flow" ? tidyFlow(figure) : tidyTable(figure),
    ),
    cautions: plainLinesOf(draft.cautions),
    undecided: plainLinesOf(draft.undecided),
    notDoing: plainLinesOf(draft.notDoing),
  };
}
