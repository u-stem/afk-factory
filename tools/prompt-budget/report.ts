import type { Lengths } from "./targets";

/** 長さと上限を比べた、1つの対象。 */
export type Budget = {
  readonly name: string;
  readonly length: number;
  readonly limit: number;
};

/**
 * 測った長さに、上限を添える。
 *
 * @param lengths 測った結果。
 * @param limits 対象の名前ごとの上限。
 * @returns 測った順の並び。上限のない対象は、上限を 0 とする。書き忘れを、超えた対象として出すため。
 */
export function budgetsOf(
  lengths: Lengths,
  limits: Readonly<Record<string, number>>,
): Budget[] {
  return Array.from(lengths, ([name, length]) => ({
    name,
    length,
    limit: limits[name] ?? 0,
  }));
}

/**
 * 上限を超えた対象ごとに、直し方を含む文を作る。
 *
 * @param budgets 長さと上限の並び。
 * @returns 超えた対象の文。1つもなければ空。
 */
export function overLimitMessages(budgets: readonly Budget[]): string[] {
  return budgets
    .filter(({ length, limit }) => length > limit)
    .map(
      ({ name, length, limit }) =>
        `${name}: 今の長さは${length}文字で、上限の${limit}文字を超えています。要らない指示を、丸ごと消せないかを考えてください。言い回しは縮めないでください。要る指示だけで超えるなら、tools/prompt-budget/limits.ts の値の隣のコメントに理由を書いて、上限を上げてください。`,
    );
}

/**
 * 全対象の長さと上限と、CLAUDE.md の長さを、表にする。
 *
 * @param budgets 長さと上限の並び。
 * @param claudeMdLength CLAUDE.md の文字数。上限はない。
 */
export function sizesTable(
  budgets: readonly Budget[],
  claudeMdLength: number,
): string {
  const rows = [
    ["対象", "長さ", "上限"],
    ...budgets.map(({ name, length, limit }) => [
      name,
      String(length),
      String(limit),
    ]),
    ["CLAUDE.md", String(claudeMdLength), "なし"],
  ];
  const widths = [0, 1, 2].map((column) =>
    Math.max(...rows.map((row) => Bun.stringWidth(row[column] ?? ""))),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) => {
          const padding = " ".repeat(
            (widths[column] ?? 0) - Bun.stringWidth(cell),
          );
          // 名前は左に、数は右に寄せる。
          return column === 0 ? `${cell}${padding}` : `${padding}${cell}`;
        })
        .join("  "),
    )
    .join("\n");
}
