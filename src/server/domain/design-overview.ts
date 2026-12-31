import {
  type AskedQuestion,
  plainLineOf,
  readQuestion,
} from "@/server/domain/asked-question";
import type {
  DesignDecision,
  PersonStep,
  RejectedOption,
} from "@/server/domain/design-decision";
import { stripControlCharacters } from "@/server/domain/untrusted-text";

/** 流れの段を、だれが行うか。`app` はこのアプリ、`you` は設計を読む人。 */
export const FLOW_ACTORS = ["app", "you"] as const;

/** ファイルの変わり方。 */
export const FILE_CHANGES = ["added", "changed", "removed"] as const;

/**
 * 変わるものを見せる図。1つの設計に、1つまでである。
 *
 * - `sample`: コマンドの出力などの見本。`lines` は、設計に書いてある行そのままである
 * - `files`: ファイルの増減
 * - `flow`: アプリが動く順番。`trunk` の順に進み、最後の段で `branches` に分かれる
 * - `table`: 場合ごとの違い。`rows` の列の数は、`head` と同じである
 *
 * `added` は、今はなくて、この変更で新しく増えるものか。`omits` は、設計にあるほかの場合を省いているか。
 */
export type DesignFigure = {
  readonly title: string;
  readonly omits: boolean;
} & (
  | {
      readonly kind: "sample";
      readonly lines: readonly {
        readonly text: string;
        readonly added: boolean;
      }[];
    }
  | {
      readonly kind: "files";
      readonly items: readonly {
        readonly path: string;
        readonly change: (typeof FILE_CHANGES)[number];
        readonly note: string;
      }[];
    }
  | {
      readonly kind: "flow";
      readonly trunk: readonly {
        readonly text: string;
        readonly by: (typeof FLOW_ACTORS)[number];
        readonly added: boolean;
      }[];
      readonly branches: readonly {
        readonly when: string;
        readonly action: string;
      }[];
    }
  | {
      readonly kind: "table";
      readonly head: readonly string[];
      readonly rows: readonly {
        readonly cells: readonly string[];
        readonly added: boolean;
      }[];
    }
);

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

/**
 * 設計の要点。承認する人が、設計の全文を読まずに判断するための1ページである。
 *
 * 欄は、上から読まれる順に並べる。書くことがない欄は、null か空である。どの文も、エージェントが書いた、信頼しない文である。
 */
export type DesignOverview = {
  /** 承認すると何が起きるかの、結論の1文。 */
  readonly headline: string;
  /** この変更をするきっかけ。今、何に困っているか。 */
  readonly reason: string | null;
  /** 取り込んだ後に変更を取り消しても、元に戻らないこと。 */
  readonly irreversible: readonly string[];
  /** 変わるもの。画面のモックアップがある設計と、文で足りる設計では、図は null。 */
  readonly change: {
    readonly text: string;
    readonly figure: DesignFigure | null;
  };
  /** 承認する前に知っておくこと。費用、限界、確かめていない前提など。 */
  readonly cautions: readonly string[];
  /** 取り込んだ後に、アプリを前の版へ戻すと困ること。 */
  readonly rollback: string | null;
  /** 決まっていない点から作った問い。 */
  readonly questions: readonly OverviewQuestion[];
  /** 承認した後に、PR のマージのほかに、人が必ずすること。 */
  readonly yourTurn: readonly PersonStep[];
  /** 期待されそうなのに、この設計がしないこと。 */
  readonly notDoing: readonly string[];
  /** 比べて採らなかった案のうち、使う人の結果が変わるもの。 */
  readonly alternatives: readonly RejectedOption[];
};

/** 問いにさせた、決まっていない点。 */
export type OpenPoints = {
  /** 設計と一緒に承認する要件の点。 */
  readonly requirements: readonly string[];
  /** 設計の点。画面のモックアップが足した点も含む。 */
  readonly design: readonly string[];
};

/** 記録した要点。 */
export type RecordedOverview = DesignOverview & {
  /** 問いにさせた、要件の点。設計の点は後で変わりうるので、どちらの点かを残す(`currentOverview`)。 */
  readonly requirementPoints: readonly string[];
};

/** エージェントが答えた要点。形と長さは確かめてあり、中身はまだ見ていない。 */
export type OverviewDraft = Omit<DesignOverview, "change" | "questions"> & {
  readonly change: {
    readonly text: string;
    /** 画面のモックアップがある設計では、頼む形に欄がない。 */
    readonly figure?: DesignFigure | null | undefined;
  };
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

/** 要点が、設計どおりかを確かめる元。 */
export type DesignSource = {
  /** 設計の全文。 */
  readonly text: string;
  /** 設計が、変える見込みとして挙げたファイル。 */
  readonly files: readonly string[];
  /** 設計が、承認の判断に使うこととして挙げたもの。欄を足す前の設計では undefined。 */
  readonly decision?: DesignDecision | undefined;
};

/** 実行ごとに記録した要点。 */
export type RunOverview = {
  readonly runId: string;
  readonly overview: RecordedOverview;
  readonly createdAt: Date;
};

/** 要点に書かせる、問いの数の上限。 */
export const OVERVIEW_QUESTIONS_MAX = 20;

/**
 * 要点の、件数と、書かせる文の長さ(コードポイントの数)の上限。
 *
 * 長い文を許すと、元の文と同じ読みにくさに戻るので、短くさせる。受け取る長さは、これより緩い(`design-overview-format.ts`)。
 */
export const DESIGN_OVERVIEW_SIZES = {
  headline: 50,
  reason: 70,
  irreversible: 3,
  change: 120,
  cautions: 4,
  yourTurn: 4,
  notDoing: 3,
  alternatives: 2,
  /** 取り返しがつかないこと、知っておくこと、前の版へ戻すと困ることの1文。 */
  warning: 60,
  /** 人がすることと、しないことの1文。 */
  item: 50,
  option: 40,
  optionReason: 60,
  title: 30,
  lines: 12,
  line: 110,
  files: 8,
  path: 80,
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

/**
 * 要点の、金額と時間の上限と、後の仕事のために実行の残りに取っておく分。設定では変えられない。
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

const filled = (text: string) => text !== "";

const linesOf = (texts: readonly string[]) =>
  texts.map(plainLineOf).filter(filled);

const optionalOf = (text: string | null) => {
  const line = plainLineOf(text ?? "");
  return line === "" ? null : line;
};

// 空でない行。続く空白は1つと数える。桁をそろえる空白の数は、写すときに変わりやすいためである。
const wordsOf = (lines: readonly string[]) =>
  lines.map((line) => line.replaceAll(/\s+/g, " ").trim()).filter(filled);

/**
 * 見本の行が、どれも、設計にこの順で書いてあるかを調べる。
 *
 * @param lines 見本の行。
 * @param source 設計の全文。
 * @returns 間の行を飛ばしているか。設計にない行があるか、1行もなければ undefined。
 */
function skipsLines(
  lines: readonly string[],
  source: string,
): boolean | undefined {
  const written = wordsOf(source.split("\n"));
  const quoted = wordsOf(lines);
  let from = 0;
  const found = quoted.every((line) => {
    const at = written.indexOf(line, from);
    from = at + 1;
    return at !== -1;
  });
  if (quoted.length === 0 || !found) return undefined;
  // 同じ行が設計に2回あることもあるので、続いた並びがどこかにあれば、飛ばしていない。
  return !written.some((_line, start) =>
    quoted.every((line, index) => written[start + index] === line),
  );
}

// ファイルの名前が、文の中に、ほかの名前の一部としてではなく出てくるか。前の `./` と、後ろの `/` は、同じ名前の書き方の違いとみなす。
const names = (text: string, path: string) =>
  new RegExp(
    String.raw`(?<![\w./-])(?:\./)?${RegExp.escape(path)}(?!/?[\w-]|\.\w)`,
    "u",
  ).test(text);

// 図の中身を整える。中身が残らないか、実物と違えば undefined。一部だけが落ちるか、設計の行を飛ばしていれば、省いた図とする。
// 実物と違う行が1つでもあれば、図ごと落とす。その行だけを落とすと、設計にない見本ができるためである。
function figureBody(
  figure: DesignFigure,
  source: DesignSource,
): DesignFigure | undefined {
  switch (figure.kind) {
    case "sample": {
      // 桁をそろえる空白は残す。
      const lines = figure.lines.map(({ text, added }) => ({
        text: stripControlCharacters(
          text.replaceAll(/[\r\n]+/g, " "),
        ).trimEnd(),
        added,
      }));
      const skips = skipsLines(
        lines.map(({ text }) => text),
        source.text,
      );
      return skips === undefined
        ? undefined
        : { ...figure, omits: figure.omits || skips, lines };
    }
    case "files": {
      const items = figure.items.map((item) => ({
        ...item,
        path: plainLineOf(item.path),
        note: plainLineOf(item.note),
      }));
      const real = ({
        path,
        note,
      }: {
        readonly path: string;
        readonly note: string;
      }) =>
        filled(path) &&
        filled(note) &&
        (source.files.includes(path) || names(source.text, path));
      return items.length > 0 && items.every(real)
        ? { ...figure, items }
        : undefined;
    }
    case "flow": {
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
      return trunk.length === 0
        ? undefined
        : { ...figure, omits, trunk, branches };
    }
    case "table": {
      const head = figure.head.map(plainLineOf);
      const rows = figure.rows
        .map((row) => ({ ...row, cells: row.cells.map(plainLineOf) }))
        .filter(
          ({ cells }) => cells.length === head.length && cells.every(filled),
        );
      return rows.length === 0 || !head.every(filled)
        ? undefined
        : {
            ...figure,
            omits: figure.omits || rows.length < figure.rows.length,
            head,
            rows,
          };
    }
  }
}

function figureOf(
  figure: DesignFigure | null | undefined,
  source: DesignSource,
): DesignFigure | null {
  const title = plainLineOf(figure?.title ?? "");
  if (figure == null || title === "") return null;
  return figureBody({ ...figure, title }, source) ?? null;
}

// 要点が、設計の挙げた件数より少なければ、設計の項目をそのまま使う。
// 取り返しがつかないことと、人がすることが、短くまとめたときに落ちると、人は、知らないまま承認するためである。
const orOfDesign = <T>(kept: readonly T[], written: readonly T[]) =>
  kept.length < written.length ? written : kept;

const stepsOf = (steps: readonly PersonStep[]) =>
  steps
    .map(({ at, text }) => ({ at, text: plainLineOf(text) }))
    .filter(({ text }) => filled(text));

/**
 * エージェントの答えを、要点として読む。
 *
 * どの欄も1行にし、空の欄は、その項目ごと落とす。残した要点は、保存した後に、いつも頼んだ形のまま読み戻せる。
 * 見本の行とファイルの名前は、設計と照らし、違えば図ごと落とす。ほかの文が設計どおりかは、確かめられない。
 * 取り返しがつかないことと、人がすることは、設計の挙げた件数より少なければ、設計の文に替える。
 *
 * @param draft 形と長さを確かめた答え。形が合わなければ undefined。
 * @param open 問いにさせた、決まっていない点。番号は、要件の点、設計の点の順に数える。
 * @param source 答えを照らす設計。
 * @returns 要点。結論か、変わるものの文が空なら undefined。
 */
export function readOverview(
  draft: OverviewDraft | undefined,
  open: OpenPoints,
  source: DesignSource,
): RecordedOverview | undefined {
  if (draft === undefined) return undefined;
  const headline = plainLineOf(draft.headline);
  const change = plainLineOf(draft.change.text);
  if (headline === "" || change === "") return undefined;
  const points = [...open.requirements, ...open.design];
  const questions: (OverviewQuestion | undefined)[] = [];
  for (const question of draft.questions) {
    questions.push(questionOf(question, points, questions));
  }
  return {
    headline,
    reason: optionalOf(draft.reason),
    irreversible: orOfDesign(
      linesOf(draft.irreversible),
      linesOf(source.decision?.irreversible ?? []),
    ),
    change: { text: change, figure: figureOf(draft.change.figure, source) },
    cautions: linesOf(draft.cautions),
    rollback: optionalOf(draft.rollback),
    questions: questions.filter((question) => question !== undefined),
    yourTurn: orOfDesign(
      stepsOf(draft.yourTurn),
      stepsOf(source.decision?.personSteps ?? []),
    ),
    notDoing: linesOf(draft.notDoing),
    alternatives: draft.alternatives
      .map(({ option, reason }) => ({
        option: plainLineOf(option),
        reason: plainLineOf(reason),
      }))
      .filter(({ option, reason }) => filled(option) && filled(reason)),
    requirementPoints: open.requirements,
  };
}

/**
 * 記録した要点から、今の設計にない点を除く。
 *
 * 画面のモックアップを直すと、モックアップが足した点は、消えるか、別の文に替わる。要点はまとめ直さないので、問いだけが残る。
 * 残した問いに答えても、答えを添える点がなく、実装に届かないので、問いごと除く。新しい点は、画面が文のまま見せる。
 *
 * @param overview 記録した要点。
 * @param points 今の設計の、決まっていない点。
 * @returns 今の設計に合う要点。元の点が1つも残らない問いは、持たない。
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
