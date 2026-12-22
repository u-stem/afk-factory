// 報告(mutation-testing-report-schema の JSON)を読み、変えた行の変異だけに絞る。

import { z } from "zod";

import type { ChangedLines } from "@/server/domain/changed-lines";

const position = z.object({
  line: z.int().min(1),
  column: z.int().min(1),
});

const mutantSchema = z.looseObject({
  status: z.string(),
  mutatorName: z.string(),
  // 置き換えの文は、schema では任意である。
  replacement: z.string().optional(),
  location: z.object({ start: position, end: position }),
});

// 絞り込みと型検査に使う欄だけを確かめる。ほかの欄は、そのまま書き出す。
const reportSchema = z.looseObject({
  files: z.record(
    z.string(),
    z.looseObject({ mutants: z.array(mutantSchema) }),
  ),
});

/** 報告の中の1つの変異。 */
export type Mutant = z.infer<typeof mutantSchema>;

/** Stryker が書いた報告。 */
export type MutationReport = z.infer<typeof reportSchema>;

/** 変異をかけない種類。設定で除いても、Stryker は `Ignored` として報告に載せる。 */
export const EXCLUDED_MUTATORS = ["StringLiteral"];

/**
 * 報告の文を読む。
 *
 * @param text 報告の JSON の文。
 * @returns 読んだ報告。
 * @throws JSON でないか、形が合わないとき。
 */
export function parseReport(text: string): MutationReport {
  return reportSchema.parse(JSON.parse(text));
}

// 変異の範囲の全体が、変えた行に入るか。終わりの列は範囲に含まれないので、1列目で終わる行は数えない。
// 終わりの行の扱いは、ファクトリーが報告を読むときの決まり(docs/factory/pipeline.md の「ミューテーションテスト」)と同じである。
function isInside(
  { location: { start, end } }: Mutant,
  changed: ReadonlySet<number>,
): boolean {
  const last =
    end.column === 1 && end.line > start.line ? end.line - 1 : end.line;
  for (let line = start.line; line <= last; line += 1) {
    if (!changed.has(line)) return false;
  }
  return true;
}

/**
 * 残す変異を選び、変異が残らないファイルを落とす。
 *
 * @param report 元の報告。
 * @param keep 残すか。
 * @returns 選んだ変異だけの報告。
 */
export function filterMutants(
  report: MutationReport,
  keep: (path: string, mutant: Mutant) => boolean,
): MutationReport {
  const files = Object.entries(report.files).flatMap(([path, file]) => {
    const mutants = file.mutants.filter((mutant) => keep(path, mutant));
    return mutants.length === 0 ? [] : [[path, { ...file, mutants }] as const];
  });
  return { ...report, files: Object.fromEntries(files) };
}

/**
 * 報告を、変えた行の中に全体が入る変異だけに絞る。除いた種類の変異と、変異が残らないファイルも落とす。
 *
 * @param report Stryker が書いた報告。
 * @param lines 対象のファイルごとの、変えた行。
 * @returns 絞った報告。
 */
export function narrowReport(
  report: MutationReport,
  lines: ChangedLines,
): MutationReport {
  return filterMutants(report, (path, mutant) => {
    const changed = lines.get(path);
    return (
      changed !== undefined &&
      !EXCLUDED_MUTATORS.includes(mutant.mutatorName) &&
      isInside(mutant, changed)
    );
  });
}

/**
 * 変異が0件の報告を作る。対象の行がないときに書く。
 *
 * @returns `files` が空の報告。
 */
export function emptyReport(): MutationReport {
  // 形が必須とする欄。値は、Stryker が書くものと同じである。
  return {
    schemaVersion: "1.0",
    thresholds: { high: 80, low: 60 },
    files: {},
  };
}
