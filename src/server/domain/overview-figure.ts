import { plainLineOf } from "@/server/domain/asked-question";

/** 流れの段を、だれが行うか。`app` はこのアプリ、`you` は読む人。 */
export const FLOW_ACTORS = ["app", "you"] as const;

/** 流れの段。 */
export type FlowStep = {
  readonly text: string;
  readonly by: (typeof FLOW_ACTORS)[number];
};

/** 表の行。 */
export type TableRow = { readonly cells: readonly string[] };

/** 図の題と、元の文にあるほかの場合を省いているか。 */
export type FigureCaption = {
  readonly title: string;
  readonly omits: boolean;
};

/** アプリが動く順番の図。`trunk` の順に進み、最後の段で `branches` に分かれる。 */
export type FlowFigure<Step extends FlowStep = FlowStep> = FigureCaption & {
  readonly kind: "flow";
  readonly trunk: readonly Step[];
  readonly branches: readonly {
    readonly when: string;
    readonly action: string;
  }[];
};

/** 場合ごとの違いの図。`rows` の列の数は、`head` と同じである。 */
export type TableFigure<Row extends TableRow = TableRow> = FigureCaption & {
  readonly kind: "table";
  readonly head: readonly string[];
  readonly rows: readonly Row[];
};

/** 図の、件数と、書かせる文の長さ(コードポイントの数)の上限。 */
export const FIGURE_SIZES = {
  title: 30,
  trunk: 5,
  step: 20,
  branches: 6,
  when: 24,
  action: 44,
  columns: 4,
  rows: 6,
  head: 20,
  /** 表の中と、ファイルの説明。 */
  cell: 40,
} as const;

const filled = (text: string) => text !== "";

/**
 * 流れの文を1行にし、空の段と枝を落とす。
 *
 * @param figure エージェントが答えた流れ。
 * @returns 流れ。一部が落ちれば、省いた図とする。段が1つも残らなければ undefined。
 */
export function tidyFlow<Step extends FlowStep>(
  figure: FlowFigure<Step>,
): FlowFigure<Step> | undefined {
  const trunk = figure.trunk
    .map((step) => ({ ...step, text: plainLineOf(step.text) }))
    .filter(({ text }) => filled(text));
  const branches = figure.branches
    .map(({ when, action }) => ({
      when: plainLineOf(when),
      action: plainLineOf(action),
    }))
    .filter(({ when, action }) => filled(when) && filled(action));
  const omits =
    figure.omits ||
    trunk.length < figure.trunk.length ||
    branches.length < figure.branches.length;
  return trunk.length === 0 ? undefined : { ...figure, omits, trunk, branches };
}

/**
 * 表の文を1行にし、見出しと列の数が合わない行と、空の欄がある行を落とす。
 *
 * @param figure エージェントが答えた表。
 * @returns 表。一部の行が落ちれば、省いた図とする。行が1つも残らないか、空の見出しがあれば undefined。
 */
export function tidyTable<Row extends TableRow>(
  figure: TableFigure<Row>,
): TableFigure<Row> | undefined {
  const head = figure.head.map(plainLineOf);
  const rows = figure.rows
    .map((row) => ({ ...row, cells: row.cells.map(plainLineOf) }))
    .filter(({ cells }) => cells.length === head.length && cells.every(filled));
  return rows.length === 0 || !head.every(filled)
    ? undefined
    : {
        ...figure,
        omits: figure.omits || rows.length < figure.rows.length,
        head,
        rows,
      };
}

/**
 * エージェントが答えた図を読む。
 *
 * @param figure 形と長さを確かめた図。図がなければ null か undefined。
 * @param tidyBody 題を整えた図の、中身を整える関数。中身が残らなければ undefined を返す。
 * @returns 図。題か中身が残らなければ null。
 */
export function readFigure<Figure extends { readonly title: string }>(
  figure: Figure | null | undefined,
  tidyBody: (titled: Figure) => Figure | undefined,
): Figure | null {
  const title = plainLineOf(figure?.title ?? "");
  if (figure == null || title === "") return null;
  return tidyBody({ ...figure, title }) ?? null;
}
