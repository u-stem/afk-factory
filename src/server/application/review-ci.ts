import {
  ciProgress,
  type CommitCheck,
  type HeadChecks,
  isFailedOutcome,
} from "@/server/domain/commit-checks";

/**
 * レビューの実行が、頼みに写す、PR の先頭のコミットの CI の結果。
 *
 * - `none`: チェックが1つも報告されていない
 * - `reported`: チェックを読めた。`running` は、終わっていないチェックがあること。`omitted` は、件数の上限で読まなかった数
 * - `unavailable`: 渡せない。読めなかったか、レビューした先頭と違うコミットのチェックを読んだか、一時停止から再開した実行である
 */
export type ReviewCi =
  | { readonly kind: "none" }
  | {
      readonly kind: "reported";
      readonly running: boolean;
      readonly checks: readonly CommitCheck[];
      readonly omitted: number;
    }
  | { readonly kind: "unavailable" };

/**
 * チェックの読み出しから、レビューの頼みに写す CI の結果を決める。
 *
 * レビューする先頭のコミットと、チェックを読んだコミットが違えば、渡せない。別のコミットの結果を、このコミットの結果として見せないため。
 *
 * @param read PR の先頭のコミットのチェックの読み出し結果。読めなかったときは undefined。
 * @param headSha レビューする先頭のコミット。
 * @returns 頼みに写す CI の結果。
 */
export function reviewCiOf(
  read: HeadChecks | undefined,
  headSha: string,
): ReviewCi {
  if (read === undefined || read.headSha !== headSha) {
    return { kind: "unavailable" };
  }
  const progress = ciProgress(read);
  return progress === "none"
    ? { kind: "none" }
    : {
        kind: "reported",
        running: progress === "running",
        checks: read.checks,
        omitted: read.omitted,
      };
}

/**
 * CI の結果に、失敗したチェックがあるか。
 *
 * @param ci 頼みに写す CI の結果。
 */
export function hasFailedCheck(ci: ReviewCi): boolean {
  return (
    ci.kind === "reported" &&
    ci.checks.some((check) => isFailedOutcome(check.outcome))
  );
}
