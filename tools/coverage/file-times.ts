// テストのファイルごとの時間を、Bun の記録から読み、長すぎるものを知らせる。
// 決まりと、超えたときの直し方は docs/development/testing.md の「ファイルごとの時間」にある。

import { z } from "zod";

/** 1つのファイルの時間の目安(ミリ秒)。超えたら知らせる。 */
export const FILE_TIME_TARGET_MS = 30_000;

/**
 * CI で失敗にする時間(ミリ秒)。
 *
 * CI の最も遅いファイルの2倍以上にする。マシンの速さのゆれで、関係のない変更を落とさないため。
 */
export const CI_FILE_TIME_LIMIT_MS = 90_000;

/** 2つの値を下げる環境変数(ミリ秒)。`run.ts` のテストが、短いテストで確かめるために使う。 */
export const LOWER_LIMIT_ENV = "TEST_FILE_TIME_LIMIT_MS";

const DOCUMENT = "docs/development/testing.md";

type Limits = { readonly targetMs: number; readonly ciLimitMs: number };

/**
 * 目安と、CI の上限を決める。
 *
 * @param lower `LOWER_LIMIT_ENV` の値。検査を緩められないよう、既定より小さい正の数だけが効く。
 */
export function fileTimeLimits(lower: string | undefined): Limits {
  const value = Number(lower);
  const cap = value > 0 ? value : Number.POSITIVE_INFINITY;
  return {
    targetMs: Math.min(FILE_TIME_TARGET_MS, cap),
    ciLimitMs: Math.min(CI_FILE_TIME_LIMIT_MS, cap),
  };
}

// `bun test --update-timings` が書く記録。値はミリ秒。
const timingsSchema = z.object({
  version: z.literal(1),
  files: z.record(z.string(), z.number()),
});

type Timings = ReadonlyMap<string, number>;

// 記録がなければ空。読めない形なら undefined。
function parseTimings(text: string | undefined): Timings | undefined {
  if (text === undefined) return new Map();
  try {
    const { files } = timingsSchema.parse(JSON.parse(text));
    return new Map(Object.entries(files));
  } catch {
    return undefined;
  }
}

function list(files: readonly (readonly [string, number])[]): string {
  return files
    .map(([path, ms]) => `  ${(ms / 1000).toFixed(1)}s  ${path}`)
    .join("\n");
}

/**
 * 今回流したファイルのうち、時間の長すぎるものを探す。
 *
 * 記録には、今回流さなかったファイルと、消したファイルの古い値も残る。値が変わったものだけを、今回のものとみなす。
 *
 * @param input `before` と `after` は、流す前と後の記録の中身。なければ undefined。
 * @returns `notices` は、知らせるだけの文。`errors` は、失敗にする理由で、CI でだけ出る。
 *     超えたファイルがなければ、どちらも空。ただし CI では、記録が更新されていないことも知らせる。
 */
export function checkFileTimes(input: {
  readonly before: string | undefined;
  readonly after: string | undefined;
  readonly limits: Limits;
  readonly ci: boolean;
}): { notices: string[]; errors: string[] } {
  const after = parseTimings(input.after);
  if (after === undefined) {
    // 黙って通すと、検査が無効になったことに気づけない。
    const message = "The test timings cannot be read";
    return input.ci
      ? { notices: [], errors: [message] }
      : { notices: [message], errors: [] };
  }
  const before = parseTimings(input.before);
  const updated = [...after].some(([path, ms]) => before?.get(path) !== ms);
  if (!updated) {
    // 失敗にはしない。テストが1件もない実行も、記録を書かずに正しく終わるため。
    return {
      notices: input.ci
        ? ["The test timings were not updated, so slow files were not checked"]
        : [],
      errors: [],
    };
  }
  const { targetMs, ciLimitMs } = input.limits;
  const slow = [...after]
    .filter(([path, ms]) => ms > targetMs && before?.get(path) !== ms)
    .sort(([, a], [, b]) => b - a);
  const failed = input.ci ? slow.filter(([, ms]) => ms > ciLimitMs) : [];
  return {
    notices:
      slow.length === 0
        ? []
        : [
            `Test files over the target of ${targetMs / 1000}s (see ${DOCUMENT}):\n${list(slow)}`,
          ],
    errors:
      failed.length === 0
        ? []
        : [
            `Test files over the CI limit of ${ciLimitMs / 1000}s (see ${DOCUMENT}):\n${list(failed)}`,
          ],
  };
}
