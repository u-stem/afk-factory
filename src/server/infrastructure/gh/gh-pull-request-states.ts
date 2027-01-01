import { z } from "zod";

import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import {
  type CiProgress,
  ciProgress,
  isFailedOutcome,
} from "@/server/domain/commit-checks";
import type { GhFailure } from "@/server/domain/gh-failure";
import { isFullName } from "@/server/domain/repository-name";
import {
  CHECK_CONTEXTS_WITH_TIMES_FIELDS,
  checksReadOf,
  contextsSchema,
  failuresReadOf,
  lastFailureAtOf,
} from "@/server/infrastructure/gh/gh-check-contexts";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import {
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { statusOf } from "@/server/infrastructure/gh/gh-pull-request-status";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 1回の問い合わせで引く PR の数。別名を1つずつ付けるので、問い合わせの文が大きくなりすぎない数にする。
const NUMBER_CHUNK = 50;

// gh の標準出力の大きさの上限。50件の状態に、PR ごとに100件のチェックが付いても、これより小さい。
const MAX_STDOUT_BYTES = 4_000_000;

// `gh pr view --json ...` と同じ欄。`autoMergeRequest` と `mergeCommit` は、gh が JSON に出す形(オブジェクトか null)に合わせて、中身の1欄だけ引く。
// 後ろの `commits` は、`gh pr view` にない欄で、最後のコミットのチェックの集まりの状態と、チェックを1つずつ読む。`ciOf` が読む。
// チェックは、PR ごとに先頭の100件まで読む。50件の PR でも、GraphQL の問い合わせのコストは1点のままである。
const FIELDS = `state mergeable baseRefName headRefOid reviewDecision autoMergeRequest { enabledAt } mergeCommit { oid } commits(last: 1) { nodes { commit { oid statusCheckRollup { state ${CHECK_CONTEXTS_WITH_TIMES_FIELDS} } } } }`;

// 最後のコミットと、そのチェックの集まり。集まりは、チェックが1つも報告されていなければ null で返る。
const commitsSchema = z.object({
  headRefOid: z.string(),
  commits: z.object({
    nodes: z.tuple([
      z.object({
        commit: z.object({
          oid: z.string(),
          statusCheckRollup: z
            .object({ state: z.string(), contexts: contextsSchema })
            .nullable(),
        }),
      }),
    ]),
  }),
});

// PR の1件の答えから、先頭のコミットの CI の進み具合を読む。
// 判定は、レビューの待ちと同じく、チェックを1つずつ見る `ciProgress` に任せる。
// 集まりの状態だけでは決めない。GitHub は、チェックが1つ落ちると、ほかが動いていても、集まりを `FAILURE` にするため。
// 必須のステータスが、まだ報告されていないとき(集まりか、チェックの1つが `EXPECTED`)は、動いていなければ `none` にする。
// 必須のチェックが始まる前に、ほかのチェックが終わっただけで、終わったとみなさないため。
// 報告されないまま残っても、`none` と同じ猶予の後に、終わったとみなす(`PullRequestCi`)。
// 最後のコミットが先頭と違うときと、形が読めないときは、読めないもの(undefined)にする。
function ciOf(value: unknown): CiProgress | undefined {
  const parsed = commitsSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const [{ commit }] = parsed.data.commits.nodes;
  if (commit.oid !== parsed.data.headRefOid) return undefined;
  const read = checksReadOf(commit.statusCheckRollup);
  const progress = ciProgress(read);
  const awaitsRequired =
    commit.statusCheckRollup?.state === "EXPECTED" ||
    read.checks.some((check) => check.outcome === "expected");
  return progress === "finished" && awaitsRequired ? "none" : progress;
}

// 先頭のコミットのチェックに、失敗したものがあることと、いちばん新しい失敗の時刻。`ciOf` が読めた答えにだけ使う。
// 件数の上限で読まなかったチェックがあれば、集まりの状態も見る。読まなかった分の失敗を、通ったと読まないため。
function failureOf(
  value: unknown,
): Pick<
  Extract<PullRequestStatus, { state: "open" }>,
  "ciFailed" | "ciFailedAt"
> {
  const rollup =
    commitsSchema.safeParse(value).data?.commits.nodes[0].commit
      .statusCheckRollup ?? null;
  const read = failuresReadOf(rollup);
  const failed =
    read.checks.some((check) => isFailedOutcome(check.outcome)) ||
    (read.omitted > 0 &&
      (rollup?.state === "FAILURE" || rollup?.state === "ERROR"));
  if (!failed || rollup === null) return {};
  const ciFailedAt = lastFailureAtOf(rollup.contexts);
  return {
    ciFailed: true,
    ...(ciFailedAt === undefined ? {} : { ciFailedAt }),
  };
}

// 開いている PR の状態に、先頭のコミットの CI の進み具合と、失敗があることを添える。読めなければ、添えない。
function withCi(
  status: PullRequestStatus | undefined,
  value: unknown,
): PullRequestStatus | undefined {
  if (status?.state !== "open") return status;
  const ci = ciOf(value);
  if (ci === undefined) return status;
  return { ...status, ci, ...failureOf(value) };
}

// PR の別名。`p<添字>` で、変数は `n<添字>` にする。
function aliasOf(index: number): string {
  return `p${index}`;
}

/**
 * 1つのリポジトリの PR を、別名を付けて、1回の問い合わせでまとめて読む問い合わせ。
 *
 * PR の番号は、問い合わせの文に埋め込まず、変数に渡す。
 * `pullRequest` は、ない番号を null で返し、答えに NOT_FOUND の誤りを付ける。ほかの別名の答えは、そのまま返る。
 *
 * @public
 * @param count 読む PR の数。
 * @returns 問い合わせの文。
 */
export function queryOf(count: number): string {
  const indexes = Array.from({ length: count }, (_, index) => index);
  const variables = indexes.map((index) => `$n${index}: Int!`).join(", ");
  const pulls = indexes
    .map(
      (index) =>
        `${aliasOf(index)}: pullRequest(number: $n${index}) { ${FIELDS} }`,
    )
    .join(" ");
  return `query($owner: String!, $name: String!, ${variables}) { repository(owner: $owner, name: $name) { ${pulls} } }`;
}

const answerSchema = z.object({
  data: z.object({
    // 読めないリポジトリ(見つからない、権限がない)は null で返る。
    repository: z.record(z.string(), z.unknown()).nullable(),
  }),
});

// GraphQL は、レビューが要らないか、まだないときの `reviewDecision` を null で返す。
// gh の JSON は同じものを空の文字列で出すので、そろえる。そろえないと、承認でないと言える PR が、読めないものになる。
function likeGhJson(value: unknown): unknown {
  return typeof value === "object" &&
    value !== null &&
    "reviewDecision" in value &&
    value.reviewDecision === null
    ? { ...value, reviewDecision: "" }
    : value;
}

/**
 * `gh` で、1つのリポジトリの複数の PR の状態を、1回の問い合わせで読む `PullRequestHost.states` を作る。
 *
 * 1回の問い合わせは、PR の数によらず、GraphQL の1点である。1つずつ読む `gh pr view` は、1つにつき1点である。
 * 認証は `gh` に任せる。読むだけで、GitHub には何も書かない。
 * 問い合わせの変数は、すべて渡す側で確かめた値にする。リポジトリの名前は `owner/name` の形、番号は正の整数のものだけを渡す。
 * 問い合わせの文に、リポジトリの名前と番号を埋め込まない。
 * 環境と作業フォルダは、`createGhPullRequests` の gh と同じにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 失敗の種類は `judgeGraphql` が決める。回数の上限なら、残りを問い合わせずに、そのことを返す。
 * ほかの失敗は、その問い合わせの番号を答えに入れず、続きの問い合わせは続ける。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `env` はサーバーの環境(`process.env`)。
 *   `timeoutMs` は、gh を1回動かすのを諦めるミリ秒。
 *   `registry` があれば、動いているコマンドを登録し、`stopAll` で止められるようにする。
 *   `onUnread` は、問い合わせのどれかが失敗したときに、最初の失敗の種類を、1回の呼び出しにつき1度だけ渡す先。省くと渡さない。
 * @returns 番号から状態への写しを返す関数。
 */
export function createGhPullRequestStates(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly registry?: ProcessRegistry | undefined;
  readonly onUnread?: ((failure: GhFailure) => void) | undefined;
}): PullRequestHost["states"] {
  return async (fullName, numbers) => {
    const states = new Map<number, PullRequestStatus>();
    // 外から来た値は、gh に渡す前に確かめる。
    if (
      !isFullName(fullName) ||
      !numbers.every((number) => Number.isSafeInteger(number) && number > 0)
    ) {
      return { states, rateLimited: false };
    }
    const slash = fullName.indexOf("/");
    const env = childEnv(options.env, {
      ...ghLoginEnv(options.env),
      ...GH_PINNED_ENV,
    });
    let told = false;
    const unread = (failure: GhFailure): void => {
      if (!told) options.onUnread?.(failure);
      told = true;
    };
    for (let start = 0; start < numbers.length; start += NUMBER_CHUNK) {
      const chunk = numbers.slice(start, start + NUMBER_CHUNK);
      const result = await runCommandResult(
        [
          options.command,
          "api",
          "graphql",
          "-f",
          `query=${queryOf(chunk.length)}`,
          "-f",
          `owner=${fullName.slice(0, slash)}`,
          "-f",
          `name=${fullName.slice(slash + 1)}`,
          // 数は `-F` で渡して、`Int` として読ませる。`-F` は `@` で始まる値をファイルとして読むが、渡すのは確かめた正の整数だけである。
          ...chunk.flatMap((number, index) => ["-F", `n${index}=${number}`]),
        ],
        {
          cwd: privateTemp(),
          env,
          timeoutMs: options.timeoutMs,
          maxStdoutBytes: MAX_STDOUT_BYTES,
          registry: options.registry,
        },
      );
      // 失敗した問い合わせの番号は、状態が分からないものとして、答えに入れない。ほかの問い合わせは続ける。
      const answer = judgeGraphql(result, usesEnvToken(env));
      // 回数の上限は、トークンに掛かる。残りの問い合わせも断られるので、続けない。
      if (!answer.ok) {
        unread(answer.failure);
        if (answer.failure === "gh_rate_limited") {
          return { states, rateLimited: true };
        }
        continue;
      }
      const parsed = answerSchema.safeParse(answer.body);
      if (!parsed.success) {
        unread("gh_unexpected");
        continue;
      }
      const { repository } = parsed.data.data;
      // 読めないリポジトリは、状態が分からないものとして、答えに入れない。
      if (repository === null) continue;
      chunk.forEach((number, index) => {
        const node = repository[aliasOf(index)];
        const status = withCi(statusOf(likeGhJson(node)), node);
        if (status !== undefined) states.set(number, status);
      });
    }
    return { states, rateLimited: false };
  };
}
