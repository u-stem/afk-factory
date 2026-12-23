import {
  ciProgress,
  type CommitCheck,
  type HeadChecks,
  isFailedOutcome,
} from "@/server/domain/commit-checks";

/**
 * 失敗したチェック1つの、ログの読み出し結果。`name` はチェックの名前。
 *
 * `read` の `steps` は、ログを切り出した失敗したステップの名前で、空なら、ログ全体から選んだ。`cut` は、長さのために行を省いたこと。`clipped` は、長い行を途中で切ったこと。
 * `unread` の `reason` は、次のどれかである。
 * - `not_actions`: GitHub Actions のジョブではない
 * - `refused`: GitHub に断られた(権限がない、期限切れ、ログがないなど)。ジョブの情報を断られ、ログを引けなかったときも、これにする
 * - `failed`: gh が失敗したか、ログが大きすぎた
 * - `empty`: ログに文がなかった
 * - `limit`: 件数か長さの上限のために、渡さなかった
 */
export type FailedCheckLog =
  | {
      readonly kind: "read";
      readonly name: string;
      readonly steps: readonly string[];
      readonly text: string;
      readonly cut: boolean;
      readonly clipped: boolean;
    }
  | {
      readonly kind: "unread";
      readonly name: string;
      readonly reason: "not_actions" | "refused" | "failed" | "empty" | "limit";
    };

/**
 * レビューの実行が、頼みに写す、PR の先頭のコミットの CI の結果。
 *
 * - `none`: チェックが1つも報告されていない
 * - `reported`: チェックを読めた。`running` は、終わっていないチェックがあること。`omitted` は、件数の上限で読まなかった数。`logs` は、失敗したチェックごとのログで、失敗がなければ持たない
 * - `unavailable`: 渡せない。読めなかったか、レビューした先頭と違うコミットのチェックを読んだか、一時停止から再開した実行で、CI の結果を入れる頼みを作り直さない
 */
export type ReviewCi =
  | { readonly kind: "none" }
  | {
      readonly kind: "reported";
      readonly running: boolean;
      readonly checks: readonly CommitCheck[];
      readonly omitted: number;
      readonly logs?: readonly FailedCheckLog[];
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
