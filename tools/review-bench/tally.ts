// 結果から、表と集計を作る。

import {
  ARM_NAMES,
  type ArmName,
  type BenchResult,
  type RunResult,
} from "./result";

// 1つの回の、1件の欠陥の結果。外れと、結果のない回を分ける。
function cellOf(run: RunResult | undefined, id: string): string {
  if (run === undefined || run.status === "not_run") return "not run";
  const marks = `${run.outsideReads > 0 ? "*" : ""}${run.unconfirmedReads > 0 ? "?" : ""}`;
  if (run.status === "no_report") return `no report${marks}`;
  const hit = run.defects.find((defect) => defect.id === id)?.hit ?? null;
  return `${hit === null ? "unjudged" : hit ? "hit" : "miss"}${marks}`;
}

function tableOf(rows: readonly (readonly string[])[]): string {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map((row) => row[column]?.length ?? 0)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths[column] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function headingOf(result: BenchResult, name: ArmName): string {
  const { prompts, model } = result.arms[name];
  const ran = new Set(
    result.runs.filter((run) => run.arm === name).flatMap((run) => run.models),
  );
  return `${name}: prompts from ${prompts}, model ${model ?? "default"}${ran.size === 0 ? "" : ` (ran ${[...ran].join(", ")})`}`;
}

// 見つけた数、指摘の総数、費用。
function totalsOf(result: BenchResult, name: ArmName): readonly string[] {
  const runs = result.runs.filter((run) => run.arm === name);
  const reviewed = runs.filter((run) => run.status === "reviewed");
  const judged = reviewed
    .flatMap((run) => run.defects)
    .filter((defect) => defect.hit !== null);
  const found = judged.filter((defect) => defect.hit === true).length;
  const cost = sum(runs.map((run) => run.reviewCostUsd + run.judgeCostUsd));
  const estimated = runs.some((run) => run.costEstimated);
  return [
    name,
    `${found} of ${judged.length} judged`,
    `${sum(reviewed.map((run) => run.findings.length))} in ${reviewed.length} reports`,
    `${estimated ? "up to " : ""}$${cost.toFixed(2)}`,
  ];
}

/**
 * 結果を、人が読む表にする。
 *
 * @param result 比べた結果。`hit` は、人が直した後の値でもよい。
 * @returns 欠陥ごとの表と、2通りの集計。
 */
export function tallyText(result: BenchResult): string {
  const rounds = [...new Set(result.runs.map((run) => run.round))].toSorted(
    (a, b) => a - b,
  );
  const columns = ARM_NAMES.flatMap((arm) =>
    rounds.map((round) => ({ arm, round })),
  );
  // 欠陥の名前は、同じ問題のどの回にも、同じ並びで入っている。
  const heads = new Map(
    result.runs.flatMap((run) =>
      run.defects.map((defect) => [defect.id, run.head] as const),
    ),
  );
  const rows = [...heads].map(([id, head]) => [
    id,
    ...columns.map(({ arm, round }) =>
      cellOf(
        result.runs.find(
          (run) => run.arm === arm && run.round === round && run.head === head,
        ),
        id,
      ),
    ),
  ]);
  const has = (test: (run: RunResult) => boolean) => result.runs.some(test);
  return [
    ...ARM_NAMES.map((name) => headingOf(result, name)),
    "",
    tableOf([
      ["defect", ...columns.map(({ arm, round }) => `${arm}${round}`)],
      ...rows,
    ]),
    "",
    tableOf([
      ["", "found", "findings", "cost with judging"],
      ...ARM_NAMES.map((name) => totalsOf(result, name)),
    ]),
    ...(has((run) => run.outsideReads > 0)
      ? ["", "* read outside the folder and the patch"]
      : []),
    ...(has((run) => run.unconfirmedReads > 0)
      ? ["", "? some reads could not be confirmed"]
      : []),
  ].join("\n");
}
