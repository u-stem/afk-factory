import { z } from "zod";

import {
  type CheckOutcome,
  type CommitCheck,
  type HeadChecks,
  isCheckOutcome,
} from "@/server/domain/commit-checks";

/**
 * コミットのチェックを、先頭の100件まで読む問い合わせの断片。
 *
 * `statusCheckRollup { ... }` の中に置く。件数の上限で読まなかった分は、`totalCount` から分かる。
 * チェックの実行(`CheckRun`)と、コミットステータス(`StatusContext`)の両方を読む。
 */
export const CHECK_CONTEXTS_FIELDS =
  "contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } }";

// 小文字にした語が `CheckOutcome` にあれば、その語。なければ `unknown`。
function knownOutcome(word: string): CheckOutcome {
  const lowered = word.toLowerCase();
  return isCheckOutcome(lowered) ? lowered : "unknown";
}

// 実行の状態と結論から、結果を決める。終わった実行(`COMPLETED`)は結論、終わっていない実行は待ちか動いている印にする。
function outcomeOfRun(status: string, conclusion: string | null): CheckOutcome {
  switch (status) {
    case "COMPLETED":
      return conclusion === null ? "unknown" : knownOutcome(conclusion);
    case "IN_PROGRESS":
      return "in_progress";
    case "QUEUED":
    case "WAITING":
    case "PENDING":
    case "REQUESTED":
      return "queued";
    default:
      return "unknown";
  }
}

/**
 * チェックの集まり(`statusCheckRollup`)の `contexts` の形。
 * `nodes` は、1つずつ `checkNodeSchema` で読む。
 */
export const contextsSchema = z.object({
  totalCount: z.number().int().nonnegative(),
  nodes: z.array(z.unknown()),
});

// チェック1つ。実行(`CheckRun`)かコミットステータス(`StatusContext`)で、知っている形のものだけを読む。
// 終わっていない実行は結論を持たない。終わった実行の結論の語は、`CheckOutcome` の語に合わせる。知らない語は `unknown` にする。
const checkNodeSchema = z.discriminatedUnion("__typename", [
  z
    .object({
      __typename: z.literal("CheckRun"),
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
    })
    .transform((node): CommitCheck => ({
      name: node.name,
      outcome: outcomeOfRun(node.status, node.conclusion),
    })),
  z
    .object({
      __typename: z.literal("StatusContext"),
      context: z.string(),
      state: z.string(),
    })
    .transform((node): CommitCheck => ({
      name: node.context,
      outcome: knownOutcome(node.state),
    })),
]);

/**
 * `contexts` の `nodes` から、読めたチェックを取り出す。形が読めなかったものは、入れない。
 *
 * @param contexts `contextsSchema` で読んだ `contexts`。
 */
export function checksOf(
  contexts: z.infer<typeof contextsSchema>,
): CommitCheck[] {
  return contexts.nodes.flatMap((node) => {
    const check = checkNodeSchema.safeParse(node);
    return check.success ? [check.data] : [];
  });
}

/**
 * チェックの集まりから、CI の進み具合を決めるための読み出しを作る。
 *
 * `ciProgress` に渡す形にそろえる。
 * 集まりの状態は、待ち(`PENDING`)かだけを読み、ほかの判定はチェックを1つずつ見る `ciProgress` に任せる。
 *
 * @param rollup チェックの集まり。チェックが1つもないコミットは、GitHub が null で返す。
 * @returns 読めたチェックと、件数の上限か形のために読まなかった数と、集まりが待ちであること。
 */
export function checksReadOf(
  rollup: {
    readonly state: string;
    readonly contexts: z.infer<typeof contextsSchema>;
  } | null,
): Pick<HeadChecks, "checks" | "omitted" | "rollupPending"> {
  if (rollup === null) return { checks: [], omitted: 0, rollupPending: false };
  const checks = checksOf(rollup.contexts);
  return {
    checks,
    omitted: Math.max(0, rollup.contexts.totalCount - checks.length),
    rollupPending: rollup.state === "PENDING",
  };
}
