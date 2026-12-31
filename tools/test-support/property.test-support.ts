// 性質テストの入口。決まりは docs/development/testing.md の「性質テスト」にある。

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
