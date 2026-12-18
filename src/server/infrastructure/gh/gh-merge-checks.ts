import { tmpdir } from "node:os";

import { z } from "zod";

import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import type { MergeCheckState } from "@/server/domain/post-merge";
import { isFullName } from "@/server/domain/repository-name";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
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
        `${aliasOf(index)}: object(oid: $o${index}) { __typename ... on Commit { statusCheckRollup { state } } }`,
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

// コミット1つ。コミットで、チェックの集まりの状態が知っている語のものだけを読む。ほかは、`safeParse` が落として、答えに入れない。
const commitSchema = z.object({
  __typename: z.literal("Commit"),
  statusCheckRollup: z
    .object({
      state: z.enum(["SUCCESS", "FAILURE", "ERROR", "PENDING", "EXPECTED"]),
    })
    .nullable(),
});

// チェックの集まりの状態を、マージの後の監視が使う状態にする。集まりがなければ、チェックが1つも付いていない。
function stateOf(
  rollup: z.infer<typeof commitSchema>["statusCheckRollup"],
): MergeCheckState {
  if (rollup === null) return "none";
  switch (rollup.state) {
    case "SUCCESS":
      return "success";
    case "FAILURE":
    case "ERROR":
      return "failure";
    case "PENDING":
    case "EXPECTED":
      return "pending";
  }
}

/**
 * `gh` で、マージのコミットのチェックの状態を読む `GithubMergeChecks` を作る。
 *
 * 認証は `gh` に任せる。読むだけで、GitHub には何も書かない。
 * 問い合わせの変数は、すべて `-f` で渡す。`-F` は `@` で始まる値をファイルとして読むので、外から来た値には使わない。
 * 問い合わせの文に、リポジトリの名前とコミットの SHA を埋め込まない。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 失敗の種類は `judgeGraphql` が決める。答えの形が読めなければ `gh_unexpected` にする。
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
        const env = ghQueryEnv(process.env);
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
            ...chunk.flatMap((sha, index) => ["-f", `o${index}=${sha}`]),
          ],
          {
            cwd: tmpdir(),
            env,
            timeoutMs: options.timeoutMs,
            registry: options.registry,
            maxStdoutBytes: options.maxStdoutBytes,
          },
        );
        const answer = judgeGraphql(result, usesEnvToken(env));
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
  };
}
