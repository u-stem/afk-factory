import { z } from "zod";

import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import {
  isFailedOutcome,
  isRunningOutcome,
} from "@/server/domain/commit-checks";
import type {
  DefaultBranchCi,
  DefaultBranchHead,
  MergeCheckState,
} from "@/server/domain/post-merge";
import { isFullName } from "@/server/domain/repository-name";
import {
  CHECK_CONTEXTS_FIELDS,
  CHECK_CONTEXTS_WITH_STEPS_FIELDS,
  checksWithCancelledRuns,
  contextsSchema,
  failedStepsOf,
} from "@/server/infrastructure/gh/gh-check-contexts";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 1回の問い合わせで引くコミットの数。別名を1つずつ付けるので、問い合わせの文が大きくなりすぎない数にする。
const SHA_CHUNK = 50;

// コミットの SHA の形。問い合わせの変数に、ほかの文字を通さない。
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// コミットの別名。`c<添字>` で、変数は `o<添字>` にする。
function aliasOf(index: number): string {
  return `c${index}`;
}

/**
 * リポジトリのコミットのチェックの状態を、別名を付けて、1回の問い合わせでまとめて読む問い合わせ。
 *
 * 集まりの状態(`statusCheckRollup`)の他に、チェックを先頭の100件まで読む。失敗が取り消しだけかを確かめるため。
 * コミットの SHA は、問い合わせの文に埋め込まず、変数に渡す。
 * `object` は、ないコミットを null で返す。コミットでないものを引いたときは `__typename` が `Commit` でない。
 *
 * @public
 * @param count 読むコミットの数。
 * @returns 問い合わせの文。
 */
export function queryOf(count: number): string {
  const indexes = Array.from({ length: count }, (_, index) => index);
  const variables = indexes
    .map((index) => `$o${index}: GitObjectID!`)
    .join(", ");
  const fields = indexes
    .map(
      (index) =>
        `${aliasOf(index)}: object(oid: $o${index}) { __typename ... on Commit { statusCheckRollup { state ${CHECK_CONTEXTS_FIELDS} } } }`,
    )
    .join(" ");
  return `query($owner: String!, $name: String!, ${variables}) { repository(owner: $owner, name: $name) { ${fields} } }`;
}

const answerSchema = z.object({
  data: z.object({
    // 読めないリポジトリ(見つからない、権限がない)は null で返る。
    repository: z.record(z.string(), z.unknown()).nullable(),
  }),
});

// チェックの集まり。状態が知っている語のものだけを読む。ほかは、`safeParse` が落として、答えに入れない。
const rollupSchema = z.object({
  state: z.enum(["SUCCESS", "FAILURE", "ERROR", "PENDING", "EXPECTED"]),
  // 使うのは、状態が失敗のときだけである。形が読めなくても、成功のコミットを落とさないよう、ここでは確かめない。
  contexts: z.unknown(),
});

type Rollup = z.infer<typeof rollupSchema>;

// コミット1つ。コミットで、チェックの集まりの状態が知っている語のものだけを読む。ほかは、`safeParse` が落として、答えに入れない。
const commitSchema = z.object({
  __typename: z.literal("Commit"),
  statusCheckRollup: rollupSchema.nullable(),
});

// 集まりの状態が失敗のとき、取り消されただけかを確かめる。
// チェックを読み切れていないときと、知らない結果があるときは、確かめられないので失敗のままにする。
// 取り消されたチェックのほかに、まだ終わっていないチェックがあれば、失敗するかもしれないので、終わるまで待つ。
function failureStateOf(rollup: Rollup): MergeCheckState {
  const contexts = contextsSchema.safeParse(rollup.contexts);
  if (!contexts.success) return "failure";
  const checks = checksWithCancelledRuns(contexts.data);
  if (checks.length !== contexts.data.totalCount) return "failure";
  if (
    checks.some(
      (check) => isFailedOutcome(check.outcome) || check.outcome === "unknown",
    )
  ) {
    return "failure";
  }
  if (!checks.some((check) => check.outcome === "cancelled")) return "failure";
  return checks.some((check) => isRunningOutcome(check.outcome))
    ? "pending"
    : "cancelled";
}

// チェックの集まりの状態を、マージの後の監視が使う状態にする。集まりがなければ、チェックが1つも付いていない。
function stateOf(rollup: Rollup | null): MergeCheckState {
  if (rollup === null) return "none";
  switch (rollup.state) {
    case "SUCCESS":
      return "success";
    case "FAILURE":
    case "ERROR":
      return failureStateOf(rollup);
    case "PENDING":
    case "EXPECTED":
      return "pending";
  }
}

/**
 * リポジトリの既定のブランチの先頭を読む問い合わせ。
 *
 * 先頭のチェックの状態は、コミットの問い合わせ(`queryOf`)と同じ形で読む。
 * `compare` は、先頭を取り込み先にして、コミットとの差を数える。`aheadBy` が0なら、先頭はコミットを含む。
 * コミットの SHA は、問い合わせの文に埋め込まず、変数に渡す。
 *
 * @public
 */
export const DEFAULT_BRANCH_HEAD_QUERY = `query($owner: String!, $name: String!, $sha: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { target { __typename ... on Commit { statusCheckRollup { state ${CHECK_CONTEXTS_FIELDS} } } } compare(headRef: $sha) { aheadBy } } } }`;

const headAnswerSchema = z.object({
  data: z.object({
    // 読めないリポジトリは null で返る。
    repository: z
      .object({
        // 既定のブランチがないリポジトリ(空のリポジトリ)は null で返る。
        defaultBranchRef: z
          .object({
            target: z.unknown(),
            // GitHub が比べられないときは null で返る。
            compare: z.object({ aheadBy: z.number().int() }).nullable(),
          })
          .nullable(),
      })
      .nullable(),
  }),
});

/**
 * リポジトリの既定のブランチの、先頭のコミットと、ジョブの手順を読む問い合わせ。
 *
 * @public
 */
export const DEFAULT_BRANCH_CI_QUERY = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { target { __typename oid ... on Commit { statusCheckRollup { ${CHECK_CONTEXTS_WITH_STEPS_FIELDS} } } } } } }`;

const ciAnswerSchema = z.object({
  data: z.object({
    // 読めないリポジトリは null で返る。既定のブランチがないリポジトリも同じである。
    repository: z
      .object({
        defaultBranchRef: z.object({ target: z.unknown() }).nullable(),
      })
      .nullable(),
  }),
});

const headCommitSchema = z.object({
  __typename: z.literal("Commit"),
  oid: z.string().regex(COMMIT_SHA),
  statusCheckRollup: z.object({ contexts: contextsSchema }).nullable(),
});

/**
 * `gh` で、マージのコミットと、既定のブランチの先頭のチェックの状態を読む `GithubMergeChecks` を作る。
 *
 * 認証は `gh` に任せる。読むだけで、GitHub には何も書かない。
 * 問い合わせの変数は、すべて `-f` で渡す。`-F` は `@` で始まる値をファイルとして読むので、外から来た値には使わない。
 * 問い合わせの文に、リポジトリの名前とコミットの SHA を埋め込まない。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 失敗の種類は `judgeGraphql` が決める。答えの形が読めなければ `gh_unexpected` にする。
 * 集まりの状態が失敗でも、読み切ったチェックに失敗がなく、取り消しがあれば、`cancelled` にする。
 * 取り消されたコミットの結果は、既定のブランチの先頭で決めるので、先頭も読む(`readDefaultBranchHead`)。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるミリ秒。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。超えたら、時間切れではなく、読めない答えとして扱う。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh と小さな上限を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns チェックの状態を読む ports。
 */
export function createGhMergeChecks(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly maxStdoutBytes: number;
}): GithubMergeChecks {
  // 問い合わせを1回動かす。変数は、すべて `-f` で渡す。
  async function ask(
    query: string,
    variables: readonly (readonly [string, string])[],
  ) {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult(
      [
        options.command,
        "api",
        "graphql",
        "-f",
        `query=${query}`,
        ...variables.flatMap(([key, value]) => ["-f", `${key}=${value}`]),
      ],
      {
        cwd: privateTemp(),
        env,
        timeoutMs: options.timeoutMs,
        registry: options.registry,
        maxStdoutBytes: options.maxStdoutBytes,
      },
    );
    return judgeGraphql(result, usesEnvToken(env));
  }

  return {
    async readMergeCheckStates(fullName, shas) {
      const states = new Map<string, MergeCheckState>();
      // 外から来た値は、gh に渡す前に確かめる。
      if (!isFullName(fullName) || !shas.every((sha) => COMMIT_SHA.test(sha))) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = fullName.indexOf("/");
      for (let start = 0; start < shas.length; start += SHA_CHUNK) {
        const chunk = shas.slice(start, start + SHA_CHUNK);
        const answer = await ask(queryOf(chunk.length), [
          ["owner", fullName.slice(0, slash)],
          ["name", fullName.slice(slash + 1)],
          ...chunk.map((sha, index): [string, string] => [`o${index}`, sha]),
        ]);
        if (!answer.ok) return answer;
        const parsed = answerSchema.safeParse(answer.body);
        if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
        const { repository } = parsed.data.data;
        // 読めないリポジトリは、コミットの状態が分からないものとして、答えに入れない。
        if (repository === null) continue;
        chunk.forEach((sha, index) => {
          const commit = commitSchema.safeParse(repository[aliasOf(index)]);
          if (commit.success) {
            states.set(sha, stateOf(commit.data.statusCheckRollup));
          }
        });
      }
      return { ok: true, value: states };
    },

    async readDefaultBranchHead(fullName, sha) {
      if (!isFullName(fullName) || !COMMIT_SHA.test(sha)) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = fullName.indexOf("/");
      const answer = await ask(DEFAULT_BRANCH_HEAD_QUERY, [
        ["owner", fullName.slice(0, slash)],
        ["name", fullName.slice(slash + 1)],
        ["sha", sha],
      ]);
      if (!answer.ok) return answer;
      const parsed = headAnswerSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      const branch = parsed.data.data.repository?.defaultBranchRef;
      if (branch === null || branch === undefined) {
        return { ok: true, value: null };
      }
      const head = commitSchema.safeParse(branch.target);
      if (!head.success) return { ok: true, value: null };
      return {
        ok: true,
        value: {
          state: stateOf(head.data.statusCheckRollup),
          containsCommit: branch.compare?.aheadBy === 0,
        } satisfies DefaultBranchHead,
      };
    },

    async readDefaultBranchCi(fullName) {
      if (!isFullName(fullName)) return { ok: false, failure: "gh_unexpected" };
      const slash = fullName.indexOf("/");
      const answer = await ask(DEFAULT_BRANCH_CI_QUERY, [
        ["owner", fullName.slice(0, slash)],
        ["name", fullName.slice(slash + 1)],
      ]);
      if (!answer.ok) return answer;
      const parsed = ciAnswerSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      const head = headCommitSchema.safeParse(
        parsed.data.data.repository?.defaultBranchRef?.target,
      );
      if (!head.success) return { ok: true, value: null };
      return {
        ok: true,
        value: {
          headSha: head.data.oid,
          failedSteps:
            head.data.statusCheckRollup === null
              ? []
              : failedStepsOf(head.data.statusCheckRollup.contexts),
        } satisfies DefaultBranchCi,
      };
    },
  };
}
