import { oneLine } from "@/server/domain/report-text";
import { stripControlCharacters } from "@/server/domain/untrusted-text";

/**
 * 図解の色の意味の値。
 *
 * - `main`: この変更がすること
 * - `good`: 問題なく済むこと、変わらないこと
 * - `person`: 読む人がすること
 * - `caution`: 戻しにくいこと、止まること
 * - `plain`: どれでもないこと
 */
export const OVERVIEW_TONES = [
  "main",
  "good",
  "person",
  "caution",
  "plain",
] as const;

/** 図解の色の意味。 */
type OverviewTone = (typeof OVERVIEW_TONES)[number];

/** 色の意味の付いた、短い語。 */
type OverviewMark = {
  readonly text: string;
  readonly tone: OverviewTone;
};

/**
 * 図解の部品。
 *
 * - `flow`: 流れ。`trunk` の順に進み、最後の所で `branches` に分かれる。分かれなければ `branches` は空である
 * - `steps`: 順番のある手順
 * - `numbers`: 上限や回数などの、大事な数
 * - `tags`: 短い語の並び
 * - `table`: 場合ごとの違い。`rows` の列の数は、`head` と同じである
 * - `diagram`: Mermaid の文。ほかの部品で表せない関係に使う
 */
export type OverviewBlock =
  | {
      readonly kind: "flow";
      readonly title: string;
      readonly trunk: readonly OverviewMark[];
      readonly branches: readonly {
        readonly when: OverviewMark;
        readonly action: string;
        readonly note: string | null;
        readonly result: OverviewMark | null;
      }[];
    }
  | {
      readonly kind: "steps";
      readonly title: string;
      readonly items: readonly {
        readonly text: string;
        readonly note: string | null;
      }[];
    }
  | {
      readonly kind: "numbers";
      readonly title: string;
      readonly items: readonly {
        readonly value: string;
        readonly note: string;
      }[];
    }
  | {
      readonly kind: "tags";
      readonly title: string;
      readonly items: readonly OverviewMark[];
    }
  | {
      readonly kind: "table";
      readonly title: string;
      readonly head: readonly string[];
      readonly rows: readonly (readonly OverviewMark[])[];
    }
  | {
      readonly kind: "diagram";
      readonly title: string;
      readonly source: string;
    };

type OverviewCore = {
  /** 今の動き。 */
  readonly before: string;
  /** この設計の後の動き。 */
  readonly after: string;
  readonly blocks: readonly OverviewBlock[];
};

/** 決まっていない点から作った、人への問い。 */
type Question = {
  readonly text: string;
  readonly options: readonly string[];
  /** 勧める選択肢の番号。1から数える。勧めがなければ null。 */
  readonly recommended: number | null;
  /** 勧める理由。勧めがなければ、勧められない理由。 */
  readonly reason: string;
};

/** 人が、設計の確認で答える問い。 */
export type OverviewQuestion = Question & {
  /** この問いの元の、決まっていない点の文。要件と設計が同じ点を書いていれば、2つ以上になる。 */
  readonly points: readonly string[];
};

/** 設計の図解。承認する人が、設計の全文を読まずに判断するための要約である。どの文も、エージェントが書いた、信頼しない文である。 */
export type DesignOverview = OverviewCore & {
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
export type OverviewDraft = OverviewCore & {
  readonly questions: readonly (Question & {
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

/**
 * 図解の、件数と長さ(コードポイントの数)の上限。
 *
 * 長い文を許すと、設計の全文と同じ読みにくさに戻るので、短くする。
 */
export const OVERVIEW_SIZES = {
  blocks: 4,
  title: 24,
  /** 今の動きと、設計の後の動き。 */
  change: 80,
  trunk: 4,
  branches: 6,
  steps: 6,
  numbers: 3,
  tags: 6,
  columns: 4,
  rows: 6,
  /** 札、流れの節、数、表の見出し。 */
  mark: 20,
  /** 流れの動き、手順、表の中。 */
  text: 40,
  note: 50,
  source: 1500,
  questions: 20,
  question: 60,
  options: 4,
  reason: 120,
} as const;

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

const lineOf = (text: string) =>
  oneLine(text, Number.POSITIVE_INFINITY, { truncated: false });

function markOf({ text, tone }: OverviewMark): OverviewMark {
  return { text: lineOf(text), tone };
}

const filled = ({ text }: { readonly text: string }) => text !== "";

const noteOf = (note: string | null) => {
  const line = lineOf(note ?? "");
  return line === "" ? null : line;
};

const resultOf = (result: OverviewMark | null) => {
  const mark = result === null ? null : markOf(result);
  return mark !== null && filled(mark) ? mark : null;
};

// 題か中身の残らない部品は undefined。残す部品は、保存した後に、頼んだ形(`DESIGN_OVERVIEW_FORMAT`)のまま読み戻せるようにする。
// 表は、見出しと列の数が合わない行と、空の欄がある行を落とす。
function blockOf(block: OverviewBlock): OverviewBlock | undefined {
  const title = lineOf(block.title);
  if (title === "") return undefined;
  switch (block.kind) {
    case "flow": {
      const trunk = block.trunk.map(markOf).filter(filled);
      const branches = block.branches
        .map(({ when, action, note, result }) => ({
          when: markOf(when),
          action: lineOf(action),
          note: noteOf(note),
          result: resultOf(result),
        }))
        .filter(({ when, action }) => filled(when) && action !== "");
      return trunk.length === 0
        ? undefined
        : { ...block, title, trunk, branches };
    }
    case "steps": {
      const items = block.items
        .map(({ text, note }) => ({ text: lineOf(text), note: noteOf(note) }))
        .filter(filled);
      return items.length < 2 ? undefined : { ...block, title, items };
    }
    case "numbers": {
      const items = block.items
        .map(({ value, note }) => ({
          value: lineOf(value),
          note: lineOf(note),
        }))
        .filter(({ value, note }) => value !== "" && note !== "");
      return items.length === 0 ? undefined : { ...block, title, items };
    }
    case "tags": {
      const items = block.items.map(markOf).filter(filled);
      return items.length === 0 ? undefined : { ...block, title, items };
    }
    case "table": {
      const head = block.head.map(lineOf);
      const rows = block.rows
        .map((row) => row.map(markOf))
        .filter((row) => row.length === head.length && row.every(filled));
      return rows.length === 0 || head.includes("")
        ? undefined
        : { ...block, title, head, rows };
    }
    case "diagram": {
      const source = stripControlCharacters(block.source).trim();
      return source === "" ? undefined : { ...block, title, source };
    }
  }
}

// 渡した点のどれにも結ばれない問いと、文が空の問いは undefined。空の選択肢があれば、番号がずれるので、選択肢ごと落として、文で答えてもらう。
function questionOf(
  {
    text,
    options,
    recommended,
    reason,
    points,
  }: OverviewDraft["questions"][number],
  open: readonly string[],
): OverviewQuestion | undefined {
  const asked = lineOf(text);
  const choices = options.map(lineOf);
  const kept = choices.includes("") ? [] : choices;
  const sources = open.filter((_point, index) => points.includes(index + 1));
  return asked === "" || sources.length === 0
    ? undefined
    : {
        text: asked,
        options: kept,
        recommended:
          recommended !== null && kept[recommended - 1] !== undefined
            ? recommended
            : null,
        reason: lineOf(reason),
        points: sources,
      };
}

/**
 * エージェントの答えを、図解として読む。
 *
 * どの文からも、見えない文字を除く。Mermaid の文のほかは、1行にする。
 * 空になった欄は、その項目ごと落とし、中身の残らない部品も落とす。残した図解は、保存した後に、いつも読み戻せる。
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
  const points = [...open.requirements, ...open.design];
  const [before, after] = [lineOf(draft.before), lineOf(draft.after)];
  const blocks = draft.blocks
    .map(blockOf)
    .filter((block) => block !== undefined);
  return before === "" || after === "" || blocks.length === 0
    ? undefined
    : {
        before,
        after,
        blocks,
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
