// 結果を、人が読む文にする。出すのは、読み出しの名前と、失敗の種類と、形(キーと型)だけである。
// GitHub の答えの値は、1つも出さない。

import { z } from "zod";

import type { Call, ReadResult } from "./run-reads";
import { ALIAS, diffShapes, shapeOf } from "./shape";

/**
 * 確かめの結論。
 *
 * - `passed`: ずれも、読めなかったものもない。対象を選ぶ間に読めなかったものは、対象を選べれば数えない
 * - `problem`: 答えの形か、偽物か、中継ぎの決まりに、直すものがある
 * - `unverified`: 対象を選べなかったか、選んだ後に読めなかったものがあるだけで、直すものがあるかは分からない(つながらない、回数の上限など)
 */
export type Verdict = "passed" | "problem" | "unverified";

/**
 * ジョブのログの、答えの形の違い。アダプターは空にして進むので、スキーマの控えには残らない。
 */
export const JOB_LOG_SHAPE_PROBLEMS = {
  noSteps: "no steps",
  noTimes: "no line starts with a time",
} as const;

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

// GitHub が、問い合わせの欄か引数か型を知らないと答えるときの、誤りの種類(`extensions.code`)。
const UNKNOWN_CODES = [
  "undefinedField",
  "undefinedType",
  "argumentNotAccepted",
] as const;

// 型と欄の名前。問い合わせに書いた名前なので出せるが、名前の形でないものは出さない。
const schemaName = z.string().regex(/^\w+$/).optional().catch(undefined);

const unknownNamesSchema = z.object({
  errors: z.array(
    z.object({
      extensions: z
        .object({
          code: z.enum(UNKNOWN_CODES),
          typeName: schemaName,
          fieldName: schemaName,
          argumentName: schemaName,
        })
        .optional()
        .catch(undefined),
    }),
  ),
});

// GitHub が知らないと答えた欄、引数、型。gh は、GraphQL の誤りでは 1 で終わり、本文を標準出力に出す。
function unknownNames({ exitCode, stdout }: Call): string[] {
  if (exitCode === 0 || stdout === undefined) return [];
  let body: unknown;
  try {
    body = JSON.parse(stdout);
  } catch {
    return [];
  }
  const errors = unknownNamesSchema.safeParse(body).data?.errors ?? [];
  return errors.flatMap(({ extensions }) =>
    extensions === undefined
      ? []
      : [
          [
            extensions.code,
            extensions.typeName,
            extensions.fieldName,
            extensions.argumentName,
          ]
            .filter((word) => word !== undefined)
            .join(" "),
        ],
  );
}

// 失敗したスキーマのパスから、データによって変わる番号を除く。
function withoutNumbers(issue: string): string {
  const [path = "", ...rest] = issue.split(" ");
  const steps = path
    .split(".")
    .map((step) =>
      ALIAS.test(step) ? "<alias>" : /^\d+$/.test(step) ? "<n>" : step,
    );
  return [steps.join("."), ...rest].join(" ");
}

// 本物の読み出しのうち、確かに直すものがある失敗。読めなかっただけの失敗と、読めたときの控えは、空にする。
function realProblems({ name, failure, schemaIssues, calls }: ReadResult) {
  if (failure === undefined) return [];
  const causes = calls.some((call) => call.refusal !== undefined)
    ? [failure]
    : [
        ...schemaIssues.map((issue) => `schema: ${withoutNumbers(issue)}`),
        ...calls.flatMap(unknownNames),
        ...Object.values(JOB_LOG_SHAPE_PROBLEMS).filter(
          (problem) => problem === failure,
        ),
      ];
  return causes.map((cause) => `GitHub: ${name}: ${cause}`);
}

/**
 * 結論と、確かに直すものがある行を決める。
 *
 * 行には、選んだ PR や Issue によって変わる番号を入れず、並びも名前の順にする。
 * 定期の確認が、前の回と同じ問題かを、出力で見分けられるようにするためである。
 *
 * @param input.discovered 対象を選ぶ間の、本物の結果。読めなくても、対象を選べたなら、`unverified` にはしない。
 * @param input.picked 対象を選べたか。
 * @param input.real 本物の結果。
 * @param input.fake 偽物の結果。偽物は手元で動くので、読めなければ、いつも直すものがある。
 * @param input.wrongFakes 偽物が GitHub の返さないものを答えた行(`buildReport`)。
 */
export function conclude(input: {
  readonly discovered: readonly ReadResult[];
  readonly picked: boolean;
  readonly real: readonly ReadResult[];
  readonly fake: readonly ReadResult[];
  readonly wrongFakes: readonly string[];
}): { readonly verdict: Verdict; readonly problems: readonly string[] } {
  const lines = [
    ...[...input.discovered, ...input.real].flatMap(realProblems),
    ...input.fake.flatMap(({ name, failure }) =>
      failure === undefined ? [] : [`fake gh: ${name}: ${failure}`],
    ),
    ...input.wrongFakes,
  ];
  const problems = [...new Set(lines)].toSorted();
  if (problems.length > 0) return { verdict: "problem", problems };
  const unread =
    !input.picked || input.real.some(({ failure }) => failure !== undefined);
  return { verdict: unread ? "unverified" : "passed", problems };
}

/**
 * 読めなかった読み出しを、報告の行にする。
 *
 * @param results 読み出しの結果。
 */
export function failureLines(results: readonly ReadResult[]): string[] {
  return statusLines(results.filter(({ failure }) => failure !== undefined));
}

/**
 * 本物と偽物の結果を、報告の文にする。
 *
 * @param input.real 本物の結果。
 * @param input.fake 偽物の結果。
 * @param input.nameOfQuery 問い合わせの文の呼び名。
 * @param input.queryNames 読む問い合わせの呼び名のすべて。
 * @returns 報告の文と、偽物が GitHub の返さないキーか型を答えた行。
 */
export function buildReport(input: {
  readonly real: readonly ReadResult[];
  readonly fake: readonly ReadResult[];
  readonly nameOfQuery: (query: string) => string | undefined;
  readonly queryNames: readonly string[];
}): { readonly text: string; readonly wrongFakes: readonly string[] } {
  const real = answers(input.real, input.nameOfQuery);
  const fake = answers(input.fake, input.nameOfQuery);
  const wrongFakes: string[] = [];
  const comparisons = [...real.keys()].toSorted().flatMap((key) => {
    const fromReal = real.get(key) ?? [];
    const fromFake = fake.get(key) ?? [];
    if (fromReal.length === 0) return [`  ${key}: no real answer to compare`];
    if (fromFake.length === 0) return [`  ${key}: the fake does not answer`];
    const diff = diffShapes(shapeOf(fromReal), shapeOf(fromFake));
    wrongFakes.push(
      ...diff.types.map((path) => `fake gh: ${key}: type differs: ${path}`),
      ...diff.onlyFake.map(
        (path) => `fake gh: ${key}: only in the fake: ${path}`,
      ),
    );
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
    wrongFakes,
  };
}
