/** 複雑さが上限を超えた関数。 */
export type ComplexFunction = {
  /** リポジトリの直下からのパス。 */
  readonly path: string;
  readonly line: number;
  /** oxlint が付けた呼び名。名前のない関数は、種類だけになる。 */
  readonly name: string;
  readonly complexity: number;
};

/** 上限を超えたまま残す関数の複雑さ。ファイルごとに、大きい順に並べる。 */
export type RecordedComplexity = Readonly<Record<string, readonly number[]>>;

const LIMITS_FILE = "tools/complexity/limits.ts";

function problemOf(
  path: string,
  functions: readonly ComplexFunction[],
  recorded: readonly number[],
): string | undefined {
  const sorted = functions.toSorted((a, b) => b.complexity - a.complexity);
  const grew = sorted.some(
    ({ complexity }, index) => complexity > (recorded[index] ?? 0),
  );
  if (grew) {
    return [
      `${path} is more complex than recorded ([${recorded.join(", ")}]):`,
      ...sorted.map(
        ({ line, name, complexity }) =>
          `  - line ${line}: ${name} is ${complexity}`,
      ),
    ].join("\n");
  }
  const now = sorted.map(({ complexity }) => complexity).join(", ");
  if (now === recorded.join(", ")) return undefined;
  return sorted.length === 0
    ? `${path} got simpler. Remove its line from ${LIMITS_FILE}.`
    : `${path} got simpler. Write this in ${LIMITS_FILE}: "${path}": [${now}],`;
}

/**
 * 上限を超えた関数を、記録と比べる。
 *
 * 関数の名前では比べず、ファイルの中で大きい順に並べて比べる。名前のない関数があり、名前を変えただけで落とさないためである。
 * そのため、同じファイルで1つを減らして別の1つを伸ばすと、大きい順に比べて記録以下なら、伸びを見つけられない。
 * 記録より下がったときも、記録を下げさせる。残すと、その分だけ、また伸びられるためである。
 *
 * @param found 上限を超えた関数。順番は問わない。
 * @param recorded 上限を超えたまま残す関数の記録。
 * @returns 直すことの文。ファイルごとに1つで、パスの順に並ぶ。記録どおりなら空。
 */
export function complexityProblems(
  found: readonly ComplexFunction[],
  recorded: RecordedComplexity,
): string[] {
  const byPath = Map.groupBy(found, ({ path }) => path);
  const paths = new Set([...byPath.keys(), ...Object.keys(recorded)]);
  return [...paths]
    .toSorted()
    .flatMap(
      (path) =>
        problemOf(path, byPath.get(path) ?? [], recorded[path] ?? []) ?? [],
    );
}
