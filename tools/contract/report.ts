// 結果を、人が読む文にする。出すのは、読み出しの名前と、失敗の種類と、形(キーと型)だけである。
// GitHub の答えの値は、1つも出さない。

import { z } from "zod";

import type { Call, ReadResult } from "./run-reads";
import { diffShapes, shapeOf } from "./shape";

/**
 * 呼び出しの呼び名。同じ呼び名の答えを、本物と偽物で比べる。
 *
 * リポジトリ、番号、コミット、ブランチ、ログイン名は、呼び名に入れない。
 *
 * @param args gh に渡した引数。
 * @param nameOfQuery 問い合わせの文の呼び名。
 */
export function callKey(
  args: readonly string[],
  nameOfQuery: (query: string) => string | undefined,
): string {
  const [command = "", subcommand = ""] = args;
  if (command === "api" && subcommand === "graphql") {
    const query = args.find((arg) => arg.startsWith("query="))?.slice(6) ?? "";
    return nameOfQuery(query) ?? "an unknown query";
  }
  if (command === "api") {
    const path = args.find((arg) => arg.startsWith("repos/")) ?? "";
    const shape = path
      .replace(/\?.*$/, "")
      .replace(/^repos\/[^/]+\/[^/]+/, "repos/<repo>")
      .replace(/\/compare\/.*$/, "/compare/<base>...<sha>")
      .replace(/\/collaborators\/[^/]+/, "/collaborators/<login>")
      .replace(/\/environments\/[^/]+/, "/environments/<name>")
      .replace(/\/\d+/g, "/<n>");
    return `GET ${shape}`;
  }
  const fields = args.indexOf("--json");
  return fields === -1
    ? `${command} ${subcommand}`
    : `${command} ${subcommand} --json ${args[fields + 1]}`;
}

// 成功した呼び出しの、JSON の答え。失敗の本文は、比べない。
function answers(
  results: readonly ReadResult[],
  nameOfQuery: (query: string) => string | undefined,
): Map<string, unknown[]> {
  const byKey = new Map<string, unknown[]>();
  for (const call of results.flatMap((result) => result.calls)) {
    const key = callKey(call.args, nameOfQuery);
    const list = byKey.get(key) ?? [];
    byKey.set(key, list);
    const value = jsonOf(call);
    if (value !== undefined) list.push(value);
  }
  return byKey;
}

function jsonOf(call: Call): unknown {
  if (call.exitCode !== 0 || call.stdout === undefined) return undefined;
  try {
    return JSON.parse(call.stdout);
  } catch {
    return undefined;
  }
}

const warningsSchema = z.object({
  extensions: z.object({
    warnings: z.array(
      z.object({ type: z.string(), data: z.record(z.string(), z.unknown()) }),
    ),
  }),
});

// GitHub が答えに添える警告。非推奨の知らせなので、種類と、データのキーだけを出す。
function warningsOf(answersByKey: Map<string, unknown[]>): string[] {
  const found = [...answersByKey].flatMap(([key, values]) =>
    values.flatMap(
      (value) =>
        warningsSchema
          .safeParse(value)
          .data?.extensions.warnings.map(
            (warning) =>
              `  ${key}: ${warning.type} (${Object.keys(warning.data).join(", ")})`,
          ) ?? [],
    ),
  );
  return [...new Set(found)];
}

function section(title: string, paths: readonly string[]): string[] {
  return paths.length === 0
    ? []
    : [`    ${title}:`, ...paths.map((path) => `      ${path}`)];
}

function statusLines(results: readonly ReadResult[]): string[] {
  return results.flatMap((result) => [
    result.failure === undefined
      ? `  parsed  ${result.name}`
      : `  FAILED  ${result.name}: ${result.failure}`,
    ...result.schemaIssues.map((issue) => `            schema: ${issue}`),
  ]);
}

/**
 * 本物と偽物の結果を、報告の文にする。
 *
 * @param input.real 本物の結果。
 * @param input.fake 偽物の結果。
 * @param input.nameOfQuery 問い合わせの文の呼び名。
 * @param input.queryNames 読む問い合わせの呼び名のすべて。
 * @returns 報告の文と、失敗か。
 *     本物か偽物に読めなかったものがあるか、偽物が GitHub の返さないキーか型を答えたときに失敗とする。
 */
export function buildReport(input: {
  readonly real: readonly ReadResult[];
  readonly fake: readonly ReadResult[];
  readonly nameOfQuery: (query: string) => string | undefined;
  readonly queryNames: readonly string[];
}): { readonly text: string; readonly failed: boolean } {
  const real = answers(input.real, input.nameOfQuery);
  const fake = answers(input.fake, input.nameOfQuery);
  // 偽物が、GitHub の返さないものを答えた呼び出し。
  const wrong: string[] = [];
  const comparisons = [...real.keys()].toSorted().flatMap((key) => {
    const fromReal = real.get(key) ?? [];
    const fromFake = fake.get(key) ?? [];
    if (fromReal.length === 0) return [`  ${key}: no real answer to compare`];
    if (fromFake.length === 0) return [`  ${key}: the fake does not answer`];
    const diff = diffShapes(shapeOf(fromReal), shapeOf(fromFake));
    if (diff.types.length > 0 || diff.onlyFake.length > 0) wrong.push(key);
    const lines = [
      ...section("type differs", diff.types),
      ...section("only in the fake", diff.onlyFake),
      // REST は、項目を選べず、すべてを返す。偽物が読まない項目を省くのは、ふつうである。
      ...section(
        "missing in the fake",
        key.startsWith("GET ") ? [] : diff.onlyReal,
      ),
      ...section("nullability differs", diff.nullability),
      ...section("not compared (empty on one side)", diff.unseen),
    ];
    return lines.length === 0 ? [`  ${key}: same`] : [`  ${key}:`, ...lines];
  });
  const unsent = [
    ...new Set(input.queryNames).difference(new Set(real.keys())),
  ];
  const warnings = warningsOf(real);
  const failed =
    wrong.length > 0 ||
    [...input.real, ...input.fake].some(
      (result) => result.failure !== undefined,
    );
  return {
    text: [
      "Reads against GitHub:",
      ...statusLines(input.real),
      "",
      "Reads against the fake gh:",
      ...statusLines(input.fake),
      "",
      "Shapes of the answers, GitHub against the fake gh:",
      ...comparisons,
      "",
      "Warnings from GitHub:",
      ...(warnings.length === 0 ? ["  none"] : warnings),
      "",
      "Queries that were not sent to GitHub:",
      ...(unsent.length === 0 ? ["  none"] : unsent.map((name) => `  ${name}`)),
    ].join("\n"),
    failed,
  };
}
