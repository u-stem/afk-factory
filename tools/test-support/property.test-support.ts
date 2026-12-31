// 性質テストの入口。決まりは docs/development/testing.md の「性質テスト」にある。

import { expect } from "bun:test";

import {
  type Arbitrary,
  array,
  assert,
  constantFrom,
  oneof,
  property,
  string,
} from "fast-check";

// 1つの性質で試す入力の数。
// 既定の100では、過去の不具合を見つけるのに足りないことがあった(67個目と174個目で見つかった)。
const RUNS = 1000;

// 乱数の種。固定して、いつも同じ入力で確かめる。
// 毎回変えると、関係のない PR が、前からあった不具合で落ちるためである。
const SEED = 1;

/**
 * 作った入力のすべてで、性質が成り立つことを確かめる。
 *
 * 成り立たない入力があれば、できるだけ短くした入力を示して失敗する。
 * 必ず `await` する。待たないと、失敗しても、テストが通ってしまうためである。
 *
 * @param inputs 入力の作り方。複数の入力は、`fast-check` の `tuple` か `record` で1つにまとめる。
 * @param holds 性質。成り立てば true を返す。
 */
export async function expectForAll<T>(
  inputs: Arbitrary<T>,
  holds: (input: T) => boolean,
): Promise<void> {
  await assert(property(inputs, holds), { numRuns: RUNS, seed: SEED });
}

/** 入力の項目ごとの、取りうる値の一覧。 */
type Choices = Readonly<Record<string, readonly unknown[]>>;

/** 一覧から値を1つずつ選んだ、入力の1つ。 */
type Combination<C extends Choices> = {
  readonly [K in keyof C]: C[K][number];
};

function isCombinationOf<C extends Choices>(
  choices: C,
  value: Readonly<Record<string, unknown>>,
): value is Combination<C> {
  return Object.entries(choices).every(([key, values]) =>
    values.includes(value[key]),
  );
}

/**
 * 項目ごとの値の一覧から、すべての組み合わせを作る。
 *
 * @param choices 項目ごとの、取りうる値の一覧。
 * @returns 組み合わせ。どれかの一覧が空なら、1つもない。
 */
export function combinations<const C extends Choices>(
  choices: C,
): readonly Combination<C>[] {
  let made: Readonly<Record<string, unknown>>[] = [{}];
  for (const [key, values] of Object.entries(choices)) {
    made = made.flatMap((one) =>
      values.map((value) => ({ ...one, [key]: value })),
    );
  }
  return made.filter((one) => isCombinationOf(choices, one));
}

// 失敗のときに示す、入力の数の上限。すべてを出すと、読めなくなるため。
const SHOWN_PROBLEMS = 3;

/**
 * 渡した入力のすべてで、問題がないことを確かめる。入力の種類に限りがあるときに使う。
 *
 * 入力が1つもなければ、何も確かめていないので、失敗にする。
 *
 * @param inputs 入力。`combinations` で作る。
 * @param problemOf 入力の問題を言う文を返す。問題がなければ undefined を返す。
 */
export function expectForEvery<T>(
  inputs: readonly T[],
  problemOf: (input: T) => string | undefined,
): void {
  const problems = inputs.flatMap((input) => {
    const problem = problemOf(input);
    return problem === undefined ? [] : [{ problem, input }];
  });

  expect({
    tried: inputs.length > 0,
    count: problems.length,
    first: problems.slice(0, SHOWN_PROBLEMS),
  }).toEqual({ tried: true, count: 0, first: [] });
}

// Markdown、HTML、端末で、意味を持つ文字と、切る所を間違えやすい文字。
const MARKS = [
  "`",
  "``",
  "```",
  "~~~",
  "<",
  ">",
  "&",
  '"',
  "\\",
  "*",
  "[",
  "]",
  "$",
  "#",
  "- ",
  " ",
  "\t",
  "\n",
  "\r\n",
  "\u2028",
  "\u202e",
  "\u200b",
  "\u001b[31m",
  "あ",
  "😀",
  "👨‍👩‍👧",
] as const;

/** 意味を持つ文字を多く含む文。空の文も作る。 */
export const trickyText: Arbitrary<string> = array(
  oneof(
    constantFrom(...MARKS),
    string({ maxLength: 3 }),
    string({ unit: "binary", maxLength: 2 }),
  ),
  { maxLength: 14 },
).map((pieces) => pieces.join(""));
