import type { ChangedLines } from "@/server/domain/changed-lines";
import { isOneOf } from "@/server/domain/is-one-of";
import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";
import type { StageLimit } from "@/server/domain/stage-cap";
import { truncateText } from "@/server/domain/untrusted-text";

/**
 * ミューテーションテストの上限。設定にはしない。
 *
 * - `capMs`: コマンドを1回流す時間
 * - `survivors`: PR 前のレビューに渡す、生き残った変異の件数
 * - `textLength`: 渡す文(元のコード、置き換えの文、種類)の1つの長さ(コードポイントの数)
 */
export const MUTATION_TEST_LIMITS = {
  capMs: 5 * 60_000,
  survivors: 30,
  textLength: 300,
} as const;

/**
 * 時間の残りが、コマンドを流すのに足りるか。
 *
 * コマンドの上限に、PR 前のレビューの上限と、PR の文を書かせる分の予備を足した分が要る。コマンドが、レビューの時間を食わないため。
 * レビューの上限を上げると、コマンドを流す条件は厳しくなる。上げたレビューの時間を、残すためである。
 *
 * @param timeLeftMs 実行の時間の残り。
 * @param review レビューの読み手1人の、効いている上限。
 */
export function hasTimeForMutationTest(
  timeLeftMs: number,
  review: StageLimit,
): boolean {
  const { reserveMs } = PRE_PR_REVIEW_LIMITS;
  return timeLeftMs >= MUTATION_TEST_LIMITS.capMs + review.capMs + reserveMs;
}

/**
 * ミューテーションテストの結果がない理由の値。
 *
 * - `review_not_run`: レビューの対象でないか、レビューを見送ったので、流さなかった
 * - `time_short`: 実行の時間の残りが足りず、流さなかった
 * - `diff_unreadable`: 変えた行を求める差分を読めず、流さなかった
 * - `timed_out`: コマンドが時間の上限までに終わらなかった
 * - `sandbox_failed`: コマンドを流す VM を使えなくなった
 * - `no_report`: コマンドが、報告を書かなかった
 * - `report_invalid`: 報告の形が合わない
 * - `report_unreadable`: 報告を読めないか、前の報告を消せなかった(消せないときは、流さない)
 * - `unreadable_record`: 保存した記録を読み戻せなかった(読み戻すときだけ付ける。書き込みでは使わない)
 */
const MUTATION_TEST_REASONS = [
  "review_not_run",
  "time_short",
  "diff_unreadable",
  "timed_out",
  "sandbox_failed",
  "no_report",
  "report_invalid",
  "report_unreadable",
  "unreadable_record",
] as const;

/** ミューテーションテストの結果がない理由。 */
export type MutationTestReason = (typeof MUTATION_TEST_REASONS)[number];

/** 値が `MutationTestReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isMutationTestReason(
  value: string | null,
): value is MutationTestReason {
  return isOneOf(MUTATION_TEST_REASONS, value);
}

// 結果がない理由の文。PR の本文に書くので、決まった文だけにし、コマンドの出力とエラーの文は入れない。
const REASON_TEXTS = {
  review_not_run: "PR 前のレビューを行わなかったため",
  time_short: "1回の実行の残りの時間が足りなかったため",
  diff_unreadable: "変更の差分を読めなかったため",
  timed_out: "コマンドが時間の上限までに終わらなかったため",
  sandbox_failed: "コマンドを実行する VM を使えなくなったため",
  no_report: "コマンドが報告を書かなかったため",
  report_invalid: "報告の形が合わなかったため",
  report_unreadable: "報告を読めないか、前の報告を消せなかったため",
  unreadable_record: "記録を読み込めず、結果は分かりません",
} as const satisfies Record<MutationTestReason, string>;

/**
 * ミューテーションテストの記録。実行ごと、検証済みのコミットごとに1件である。
 *
 * コマンドを流す前に、途中(`started`)の行を書き、終えたら結果(`finished`)に書き換える。
 */
export type MutationTest = {
  readonly runId: string;
  /** 検証済みの先頭のコミット。 */
  readonly headSha: string;
  /** 始めた時刻。 */
  readonly createdAt: Date;
} & (
  | { readonly state: "started" }
  | {
      readonly state: "finished";
      /** 報告を読めた。 */
      readonly outcome: "reported";
      readonly reason: null;
      /** 変えた行に重なる変異の数。状態によらず数える。 */
      readonly mutantCount: number;
      /** PR 前のレビューに渡した、生き残った変異の数。レビューを起こす前に決めるので、頼みを送る前にレビューが失敗しても、残る。 */
      readonly handedCount: number;
    }
  | {
      readonly state: "finished";
      readonly outcome: "no_result";
      readonly reason: MutationTestReason;
      readonly mutantCount: null;
      readonly handedCount: null;
    }
);

/** 終えたミューテーションテストの記録。 */
export type FinishedMutationTest = Extract<
  MutationTest,
  { readonly state: "finished" }
>;

// 結果の文の後ろに足す文。今の先頭のものと、読み違えられないようにする。
// `noun` は、何の時点かを言う語。結果がないときに「結果です」と続けないよう、呼ぶ側が選ぶ。
function asOf(
  when: { readonly atCreation: boolean; readonly beforeFix: boolean },
  noun: "結果" | "記録",
): string {
  if (when.atCreation && when.beforeFix) {
    return `。PR を作ったときの、PR 前のレビューの指摘を直す前の${noun}です`;
  }
  if (when.atCreation) return `。PR を作ったときの${noun}です`;
  return when.beforeFix ? `。PR 前のレビューの指摘を直す前の${noun}です` : "";
}

/**
 * PR の本文の記録に書く、ミューテーションテストの1行を作る。
 *
 * @param test 終えた記録。
 * @param when.atCreation 修正の実行が、PR を作った実行の記録から書くか。
 * @param when.beforeFix 記録の先頭を、PR 前のレビューの指摘の直しが、後のコミットに替えたか。
 * @returns 変異の数か、結果がない理由を書いた1行。
 */
export function mutationTestLine(
  test: FinishedMutationTest,
  when: { readonly atCreation: boolean; readonly beforeFix: boolean },
): string {
  const result =
    test.outcome === "reported"
      ? `変えた行の変異${test.mutantCount}件、PR 前のレビューに渡した生き残り${test.handedCount}件`
      : `結果なし（${REASON_TEXTS[test.reason]}）`;
  return `ミューテーションテスト: ${result}${asOf(when, test.outcome === "reported" ? "結果" : "記録")}`;
}

/** ファイルの中の位置。行も列も、1から数える。 */
type Position = { readonly line: number; readonly column: number };

/** 報告の中の1つの変異。形は mutation-testing-report-schema の、使う欄だけである。 */
export type Mutant = {
  /** 報告が書いたままのパス。 */
  readonly path: string;
  readonly status: string;
  readonly mutatorName: string;
  /** `end` の位置の文字は、範囲に含まない。 */
  readonly location: { readonly start: Position; readonly end: Position };
  /** 置き換えの文。報告が書かなければ undefined。 */
  readonly replacement?: string | undefined;
};

/** PR 前のレビューに渡す、生き残った変異の1つ。 */
export type SurvivingMutant = {
  readonly path: string;
  readonly start: Position;
  readonly end: Position;
  readonly mutator: string;
  /** 検証したコミットの、置き換える前のコード。読めなければ null。 */
  readonly original: string | null;
  /** 置き換えの文。報告になければ null。 */
  readonly replacement: string | null;
};

/** PR 前のレビューに渡す、生き残った変異。 */
export type Survivors = {
  /** 場所の順の変異。 */
  readonly mutants: readonly SurvivingMutant[];
  /** 上限を超えて、`mutants` に入れなかった件数。 */
  readonly omitted: number;
};

// テストが見つけなかった変異の状態。ほかの状態(見つけた、時間切れ、コンパイルできないなど)は、足りないテストを示さない。
const SURVIVING_STATUSES = ["Survived", "NoCoverage"] as const;

function overlaps(mutant: Mutant, lines: ReadonlySet<number>): boolean {
  const { start, end } = mutant.location;
  // 範囲の終わりは含まないので、次の行の1列目で終わる変異は、その行に触れていない。
  const last =
    end.column === 1 && end.line > start.line ? end.line - 1 : end.line;
  // 変えた行のほうを回す。報告の行の番号は、信頼しない数で、いくらでも大きくできる。
  for (const line of lines) {
    if (start.line <= line && line <= last) return true;
  }
  return false;
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function byPlace(left: Mutant, right: Mutant): number {
  const [a, b] = [left.location.start, right.location.start];
  return (
    compareText(left.path, right.path) || a.line - b.line || a.column - b.column
  );
}

/**
 * 変えた行に重なる変異を数え、生き残ったものから、レビューに渡すものを選ぶ。
 *
 * 1つのファイルに偏らないよう、ファイルを順に回って1件ずつ取り、上限(`MUTATION_TEST_LIMITS.survivors`)まで選ぶ。
 * パスは読み替えない。リポジトリ直下からのパスと一致しない変異は、変えた行の変異とみなさない。
 *
 * @param mutants 報告の変異。
 * @param changed 変えた行。
 * @returns `total` は、状態によらない、変えた行の変異の数。`chosen` は、場所の順の、渡す変異。`omitted` は、上限を超えた生き残りの数。
 */
export function chooseSurvivors(
  mutants: readonly Mutant[],
  changed: ChangedLines,
): {
  readonly total: number;
  readonly chosen: readonly Mutant[];
  readonly omitted: number;
} {
  const touched = mutants.filter((mutant) => {
    const lines = changed.get(mutant.path);
    return lines !== undefined && overlaps(mutant, lines);
  });
  const survived = touched
    .filter((mutant) => isOneOf(SURVIVING_STATUSES, mutant.status))
    .toSorted(byPlace);
  // ファイルの中の何番目かで並べると、ファイルを順に回って1件ずつ取る並びになる。並べ替えは安定なので、同じ番目はパスの順に残る。
  const seen = new Map<string, number>();
  const chosen = survived
    .map((mutant) => {
      const round = seen.get(mutant.path) ?? 0;
      seen.set(mutant.path, round + 1);
      return { mutant, round };
    })
    .toSorted((left, right) => left.round - right.round)
    .slice(0, MUTATION_TEST_LIMITS.survivors)
    .map(({ mutant }) => mutant)
    .toSorted(byPlace);
  return {
    total: touched.length,
    chosen,
    omitted: survived.length - chosen.length,
  };
}

// 長い文を切り、切った印を付ける。
function clipped(text: string): string {
  const cut = truncateText(text, MUTATION_TEST_LIMITS.textLength, "start");
  return cut.truncated ? `${cut.text}…` : cut.text;
}

// 変異の範囲の文を、ファイルの中身から切り出す。範囲がファイルの外なら、空になる。
function codeAt(lines: readonly string[], mutant: Mutant): string {
  const { start, end } = mutant.location;
  return lines
    .slice(start.line - 1, end.line)
    .map((text, index) => {
      const line = start.line + index;
      return text.slice(
        line === start.line ? start.column - 1 : 0,
        line === end.line ? end.column - 1 : undefined,
      );
    })
    .join("\n");
}

/**
 * 選んだ変異に、元のコードを付けて、レビューに渡す形にする。長い文は切り、`…` を付ける。
 *
 * @param mutant 選んだ変異。
 * @param lines 検証したコミットの、変異のファイルの行。読めなければ undefined。
 * @returns 渡す変異。
 */
export function survivingMutantOf(
  mutant: Mutant,
  lines: readonly string[] | undefined,
): SurvivingMutant {
  return {
    path: mutant.path,
    start: mutant.location.start,
    end: mutant.location.end,
    mutator: clipped(mutant.mutatorName),
    original: lines === undefined ? null : clipped(codeAt(lines, mutant)),
    replacement:
      mutant.replacement === undefined ? null : clipped(mutant.replacement),
  };
}
