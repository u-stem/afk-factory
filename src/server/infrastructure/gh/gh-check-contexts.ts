import { z } from "zod";

import {
  type CheckJob,
  type CheckOutcome,
  type CommitCheck,
  type HeadChecks,
  isCheckOutcome,
  isFailedOutcome,
} from "@/server/domain/commit-checks";

// 断片を作る。`run` と `suite` と `status` は、チェックの実行と、そのまとまりと、コミットステータスに足す欄。足すときは、末尾に空白を付ける。
function contextsFields(run = "", suite = "", status = ""): string {
  return `contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { ${run}name status conclusion checkSuite { ${suite}conclusion } } ... on StatusContext { ${status}context state } } }`;
}

/**
 * コミットのチェックを、先頭の100件まで読む問い合わせの断片。
 *
 * `statusCheckRollup { ... }` の中に置く。件数の上限で読まなかった分は、`totalCount` から分かる。
 * チェックの実行(`CheckRun`)と、コミットステータス(`StatusContext`)の両方を読む。
 * `checkSuite` は、チェックが属するまとまりで、GitHub Actions では、ワークフローの実行1回分である。
 */
export const CHECK_CONTEXTS_FIELDS = contextsFields();

/** `CHECK_CONTEXTS_FIELDS` に、GitHub Actions のジョブを引くための欄(`CheckJob`)を足した断片。 */
export const CHECK_CONTEXTS_WITH_JOBS_FIELDS = contextsFields(
  "databaseId startedAt completedAt ",
  "app { slug } workflowRun { databaseId } ",
);

/** `CHECK_CONTEXTS_FIELDS` に、失敗した時刻を読むための欄(`lastFailureAtOf`)を足した断片。 */
export const CHECK_CONTEXTS_WITH_TIMES_FIELDS = contextsFields(
  "completedAt ",
  "",
  "createdAt ",
);

/** `CHECK_CONTEXTS_FIELDS` に、ジョブの手順を読むための欄(`failedStepsOf`)を足した断片。 */
export const CHECK_CONTEXTS_WITH_STEPS_FIELDS = contextsFields(
  "steps(first: 100) { nodes { name conclusion } } ",
);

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

// 読めたチェックと、チェックの実行(`CheckRun`)かと、それが属するまとまりが、取り消されて終わったかと、結果が付いた時刻と、失敗した手順の名前。
type ReadCheck = {
  readonly check: CommitCheck;
  readonly isRun: boolean;
  readonly suiteCancelled: boolean;
  readonly endedAt: Date | null | undefined;
  readonly failedSteps: readonly string[];
};

// GitHub Actions が作ったチェックの、アプリの名前。ほかのアプリのチェックは、ジョブのログを持たない。
const ACTIONS_APP = "github-actions";

// ジョブを引くための欄。頼まない問い合わせもあり、欠けても、形が違っても、チェックは読めたものとするため、null にする。
const idSchema = z.number().int().positive().nullish().catch(null);
const timeSchema = z.iso
  .datetime()
  .transform((time) => new Date(time))
  .nullish()
  .catch(null);
const checkSuiteSchema = z.object({
  conclusion: z.string().nullable(),
  app: z.object({ slug: z.string() }).nullish().catch(null),
  workflowRun: z.object({ databaseId: idSchema }).nullish().catch(null),
});

const stepsSchema = z
  .object({
    nodes: z.array(
      z.object({ name: z.string(), conclusion: z.string().nullable() }),
    ),
  })
  .nullish()
  .catch(null);

// チェックの実行から、GitHub Actions のジョブを読む。ほかのアプリの実行と、ID のない実行は undefined。
function jobOf(node: {
  readonly databaseId?: number | null | undefined;
  readonly startedAt?: Date | null | undefined;
  readonly completedAt?: Date | null | undefined;
  readonly checkSuite?: z.infer<typeof checkSuiteSchema> | undefined;
}): CheckJob | undefined {
  const { databaseId, checkSuite } = node;
  if (databaseId == null || checkSuite?.app?.slug !== ACTIONS_APP) {
    return undefined;
  }
  return {
    id: databaseId,
    runId: checkSuite.workflowRun?.databaseId ?? null,
    startedAt: node.startedAt ?? null,
    completedAt: node.completedAt ?? null,
  };
}

// チェック1つ。実行(`CheckRun`)かコミットステータス(`StatusContext`)で、知っている形のものだけを読む。
// 終わっていない実行は結論を持たない。終わった実行の結論の語は、`CheckOutcome` の語に合わせる。知らない語は `unknown` にする。
const checkNodeSchema = z.discriminatedUnion("__typename", [
  z
    .object({
      __typename: z.literal("CheckRun"),
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      databaseId: idSchema,
      startedAt: timeSchema,
      completedAt: timeSchema,
      checkSuite: checkSuiteSchema.optional(),
      steps: stepsSchema,
    })
    .transform((node): ReadCheck => {
      const job = jobOf(node);
      return {
        check: {
          name: node.name,
          outcome: outcomeOfRun(node.status, node.conclusion),
          ...(job === undefined ? {} : { job }),
        },
        isRun: true,
        suiteCancelled: node.checkSuite?.conclusion === "CANCELLED",
        endedAt: node.completedAt,
        failedSteps: (node.steps?.nodes ?? [])
          .filter(({ conclusion }) => conclusion === "FAILURE")
          .map(({ name }) => name),
      };
    }),
  z
    .object({
      __typename: z.literal("StatusContext"),
      context: z.string(),
      state: z.string(),
      createdAt: timeSchema,
    })
    .transform((node): ReadCheck => ({
      check: { name: node.context, outcome: knownOutcome(node.state) },
      isRun: false,
      suiteCancelled: false,
      endedAt: node.createdAt,
      failedSteps: [],
    })),
]);

// `contexts` の `nodes` から、読めたチェックを取り出す。形が読めなかったものは、入れない。
function readChecks(contexts: z.infer<typeof contextsSchema>): ReadCheck[] {
  return contexts.nodes.flatMap((node) => {
    const read = checkNodeSchema.safeParse(node);
    return read.success ? [read.data] : [];
  });
}

/**
 * `contexts` の `nodes` から、読めたチェックを取り出す。取り消された実行の中の失敗は、取り消しにする。
 *
 * 分けた job の結果をまとめる job(`if: always()`)は、実行が取り消されると、失敗で終わる。
 * それを失敗と読むと、何も失敗していないのに、人を呼ぶ。
 *
 * @param contexts `contextsSchema` で読んだ `contexts`。
 * @returns 読めたチェック。形が読めなかったものは、入れない。
 */
export function checksWithCancelledRuns(
  contexts: z.infer<typeof contextsSchema>,
): CommitCheck[] {
  return readChecks(contexts).map(settledCheck);
}

// 取り消された実行の中の失敗を、取り消しにしたチェック。
function settledCheck({
  check,
  suiteCancelled,
}: ReturnType<typeof readChecks>[number]): CommitCheck {
  return suiteCancelled && isFailedOutcome(check.outcome)
    ? { ...check, outcome: "cancelled" }
    : check;
}

/**
 * チェックの集まりから、失敗を見つけるための読み出しを作る。
 *
 * `checksReadOf` と同じ読み出しで、取り消された実行の中の失敗だけを、取り消しにする(`checksWithCancelledRuns`)。
 *
 * @param rollup チェックの集まり。チェックが1つもないコミットは、GitHub が null で返す。
 * @param jobsRefused ジョブを引くための欄を GitHub に断られ、欄なしで読んだか。
 */
export function failuresReadOf(
  ...[rollup, jobsRefused = false]: Parameters<typeof checksReadOf>
): ReturnType<typeof checksReadOf> {
  return readOf(rollup, jobsRefused, settledCheck);
}

/**
 * チェックの集まりから、いちばん新しい失敗の時刻を読む。失敗の数え方は、`failuresReadOf` と同じである。
 *
 * @param contexts `CHECK_CONTEXTS_WITH_TIMES_FIELDS` で読んだ `contexts`。
 * @returns 失敗したチェックの、結果が付いた時刻。失敗がないか、時刻を読めなければ undefined。
 */
export function lastFailureAtOf(
  contexts: z.infer<typeof contextsSchema>,
): Date | undefined {
  const times = readChecks(contexts).flatMap((read) =>
    read.endedAt != null && isFailedOutcome(settledCheck(read).outcome)
      ? [read.endedAt.getTime()]
      : [],
  );
  return times.length === 0 ? undefined : new Date(Math.max(...times));
}

/**
 * チェックの集まりから、失敗した手順の名前を読む。失敗の数え方は、`failuresReadOf` と同じである。
 *
 * 失敗しても続ける手順(`continue-on-error`)のために、ジョブが成功していれば、数えない。
 *
 * @param contexts `CHECK_CONTEXTS_WITH_STEPS_FIELDS` で読んだ `contexts`。
 * @returns 失敗したジョブの、失敗した手順の名前。同じ名前が重なることがある。
 */
export function failedStepsOf(
  contexts: z.infer<typeof contextsSchema>,
): readonly string[] {
  return readChecks(contexts).flatMap((read) =>
    isFailedOutcome(settledCheck(read).outcome) ? read.failedSteps : [],
  );
}

/**
 * チェックの集まりから、CI の進み具合を決めるための読み出しを作る。
 *
 * `ciProgress` に渡す形にそろえる。
 * 集まりの状態は、待ち(`PENDING`)かだけを読み、ほかの判定はチェックを1つずつ見る `ciProgress` に任せる。
 *
 * @param rollup チェックの集まり。チェックが1つもないコミットは、GitHub が null で返す。
 * @param jobsRefused ジョブを引くための欄を GitHub に断られ、欄なしで読んだか。真なら、チェックの実行に印(`jobRefused`)を付ける。コミットステータスは、ジョブでないと分かるので、付けない。
 * @returns 読めたチェックと、件数の上限か形のために読まなかった数と、集まりが待ちであること。
 */
export function checksReadOf(
  rollup: {
    readonly state: string;
    readonly contexts: z.infer<typeof contextsSchema>;
  } | null,
  jobsRefused = false,
): Pick<HeadChecks, "checks" | "omitted" | "rollupPending"> {
  return readOf(rollup, jobsRefused, ({ check }) => check);
}

// 読めたチェックを1つずつ `checkOf` に通して、読み出しを作る。
function readOf(
  rollup: Parameters<typeof checksReadOf>[0],
  jobsRefused: boolean,
  checkOf: (read: ReturnType<typeof readChecks>[number]) => CommitCheck,
): ReturnType<typeof checksReadOf> {
  if (rollup === null) return { checks: [], omitted: 0, rollupPending: false };
  const checks = readChecks(rollup.contexts).map((read): CommitCheck => ({
    ...checkOf(read),
    ...(jobsRefused && read.isRun ? { jobRefused: true } : {}),
  }));
  return {
    checks,
    omitted: Math.max(0, rollup.contexts.totalCount - checks.length),
    rollupPending: rollup.state === "PENDING",
  };
}
