// 結果のファイルの形と、読み書き。

import { renameSync, writeFileSync } from "node:fs";

import { z } from "zod";

import { findingSchema } from "./arm-messages";

/** 比べる2通りの名前。 */
export const ARM_NAMES = ["A", "B"] as const;

/** 比べる2通りの、どちらか。 */
export type ArmName = (typeof ARM_NAMES)[number];

const defectResultSchema = z.object({
  id: z.string(),
  /** 見つけたか。人が直してよいのは、この欄だけである。判定していなければ null。 */
  hit: z.boolean().nullable(),
  /** 根拠にした指摘の番号。同じ回の `findings` を、1から数える。 */
  evidence: z.array(z.number()),
  reason: z.string(),
});

const runSchema = z.object({
  arm: z.enum(ARM_NAMES),
  round: z.number().int().min(1),
  pr: z.number(),
  head: z.string(),
  /** `no_report` は、流したが報告を得られなかった回。`not_run` は、流さなかった回。 */
  status: z.enum(["reviewed", "no_report", "not_run"]),
  /** 報告を得られなかったか、流さなかった理由。 */
  reason: z.string().nullable(),
  defects: z.array(defectResultSchema),
  findings: z.array(findingSchema),
  /** レビューと判定の金額(米ドル)。 */
  reviewCostUsd: z.number(),
  judgeCostUsd: z.number(),
  /** 金額の分からない起動を、上限で数えたか。 */
  costEstimated: z.boolean(),
  outsideReads: z.number(),
  unconfirmedReads: z.number(),
  models: z.array(z.string()),
});

const armSchema = z.object({
  /** 指示文の元。コミットか、作業ツリーである。 */
  prompts: z.string(),
  /** 頼んだモデル。渡さなければ null。 */
  model: z.string().nullable(),
});

const resultSchema = z.object({
  startedAt: z.string(),
  judgeModel: z.string(),
  arms: z.object({ A: armSchema, B: armSchema }),
  runs: z.array(runSchema),
});

/** 比べた結果。 */
export type BenchResult = z.infer<typeof resultSchema>;

/** 1つの問題を、1通りで1回流した結果。 */
export type RunResult = BenchResult["runs"][number];

/**
 * 結果をファイルに書く。書く途中で止まっても、前の結果が残るよう、書き終えてから置き換える。
 *
 * @param file 結果のファイル。
 * @param result 書く結果。
 */
export function writeResult(file: string, result: BenchResult): void {
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(result, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * 結果のファイルを読む。人が手で直したものも読む。
 *
 * @param file 結果のファイル。
 * @throws 読めないか、形が合わないとき。
 */
export async function readResult(file: string): Promise<BenchResult> {
  const parsed = resultSchema.safeParse(await Bun.file(file).json());
  if (parsed.success) return parsed.data;
  throw new Error(
    `The result file is not in the form:\n${z.prettifyError(parsed.error)}`,
  );
}
