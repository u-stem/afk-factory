// 生き残った変異から、型検査が捕まえるものを除く。型検査の流し方は、引数で受ける。

import { filterMutants, type Mutant, type MutationReport } from "./report";

// テストが見つけなかった変異の状態。
// `src/server/domain/mutation-test.ts` の `SURVIVING_STATUSES` の写しである。揃っていることは、`exclude.small.test.ts` が確かめる。
const SURVIVING_STATUSES = ["Survived", "NoCoverage"];

// 置き換えの文に、括弧を足す種類。
// 報告の文は、式を単独で書いたもので、元のコードにあった括弧を持たない。
// `(a ?? b).trim() || c` を `a ?? b || c` にすると、変異のせいではない誤りが出る。
const PARENTHESIZED_MUTATORS = [
  "BitwiseOperator",
  "BooleanLiteral",
  "LogicalOperator",
  "MethodExpression",
  "UnaryOperator",
];

/** 置き換えの文がある変異。 */
export type ReplaceableMutant = Mutant & { readonly replacement: string };

/**
 * 変異を1つ当てて、型検査を流す関数。同じ関数を、重ねて呼ばない。
 *
 * - `caught`: 型の誤りが出た
 * - `passed`: 型検査が通った
 * - `unknown`: 確かめられなかった(途中で止めた、起動に失敗した)
 */
export type MutantCheck = (
  path: string,
  mutant: ReplaceableMutant,
) => Promise<"caught" | "passed" | "unknown">;

/** 除いた結果。 */
export type Exclusion = {
  /** 捕まる変異を除いた報告。 */
  readonly report: MutationReport;
  /** 除いた件数。 */
  readonly excluded: number;
  /** 確かめられずに残した、生き残りの件数。 */
  readonly unchecked: number;
};

function isReplaceable(mutant: Mutant): mutant is ReplaceableMutant {
  return mutant.replacement !== undefined;
}

/**
 * 報告にある、生き残った変異を選ぶ。
 *
 * ファイルを順に回って1件ずつ取り、ファイルの中では場所の順にする。
 * ファクトリーがレビューに渡すものを選ぶ順(`chooseSurvivors`)と同じなので、途中で止めても、渡されるものから先に確かめている。
 *
 * @param report 変えた行に絞った報告。
 * @returns 確かめる順の変異。
 */
export function survivorsOf(
  report: MutationReport,
): readonly { readonly path: string; readonly mutant: Mutant }[] {
  return Object.entries(report.files)
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
    .flatMap(([path, { mutants }]) =>
      mutants
        .filter((mutant) => SURVIVING_STATUSES.includes(mutant.status))
        .toSorted(
          ({ location: { start: a } }, { location: { start: b } }) =>
            a.line - b.line || a.column - b.column,
        )
        .map((mutant, round) => ({ path, mutant, round })),
    )
    .toSorted((left, right) => left.round - right.round)
    .map(({ path, mutant }) => ({ path, mutant }));
}

/**
 * 生き残りを1件ずつ型検査で確かめ、捕まるものを報告から除く。中断が届いたら、残りは確かめずに残す。
 *
 * @param report 変えた行に絞った報告。
 * @param checks 並べて使う型検査。数が、並べる数になる。
 * @param signal 締め切りか中断を伝える。
 * @returns 除いた報告と、件数。
 */
export async function excludeCaught(
  report: MutationReport,
  checks: readonly MutantCheck[],
  signal: AbortSignal,
): Promise<Exclusion> {
  const survivors = survivorsOf(report);
  // 並べた型検査が、1つの並びから順に取る。
  const queue = survivors.values();
  const caught = new Set<Mutant>();
  let checked = 0;
  const lanes = await Promise.allSettled(
    checks.map(async (check) => {
      for (const { path, mutant } of queue) {
        if (signal.aborted) return;
        if (!isReplaceable(mutant)) continue;
        const verdict = await check(path, mutant);
        if (verdict !== "unknown") checked += 1;
        if (verdict === "caught") caught.add(mutant);
      }
    }),
  );
  // 1つが失敗しても、ほかの型検査が終わるのを待ってから伝える。先に伝えると、動いている間に写しを消されるため。
  const failed = lanes.find((lane) => lane.status === "rejected");
  if (failed !== undefined) throw failed.reason;
  return {
    report: filterMutants(report, (_path, mutant) => !caught.has(mutant)),
    excluded: caught.size,
    unchecked: survivors.length - checked,
  };
}

/**
 * ファイルの中身に、変異を1つ当てる。
 *
 * @param source 元の中身。
 * @param mutant 当てる変異。
 * @returns 当てた後の中身。
 */
export function applyMutant(source: string, mutant: ReplaceableMutant): string {
  const { start, end } = mutant.location;
  const lineStarts = [0];
  for (const match of source.matchAll(/\r\n?|[\n\u2028\u2029]/g)) {
    lineStarts.push(match.index + match[0].length);
  }
  const offsetOf = ({ line, column }: typeof start) =>
    (lineStarts[line - 1] ?? source.length) + column - 1;
  const text = PARENTHESIZED_MUTATORS.includes(mutant.mutatorName)
    ? `(${mutant.replacement})`
    : mutant.replacement;
  return source.slice(0, offsetOf(start)) + text + source.slice(offsetOf(end));
}
