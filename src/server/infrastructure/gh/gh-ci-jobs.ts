import { z } from "zod";

import type { GithubCiJobs } from "@/server/application/ports/github-ci-jobs";
import { isFullName } from "@/server/domain/repository-name";
import {
  CHECK_CONTEXTS_FIELDS,
  CHECK_CONTEXTS_WITH_JOBS_FIELDS,
  failuresReadOf,
} from "@/server/infrastructure/gh/gh-check-contexts";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  isGraphqlRefusal,
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { judgeRestText } from "@/server/infrastructure/gh/gh-rest-outcome";
import {
  headChecksFields,
  headChecksNodeSchema,
} from "@/server/infrastructure/gh/gh-review-pull-requests";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

function ciChecksQuery(contextsFields: string): string {
  return `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { __typename ${headChecksFields(contextsFields)} } } }`;
}

/**
 * PR の先頭のコミットのチェックを、PR の番号で読む問い合わせ。
 *
 * ファクトリーが作った PR は、番号だけを持ち、ID を持たないため、番号で引く。
 * リポジトリの名前と番号は、問い合わせの文に埋め込まず、変数に渡す。
 *
 * @public
 */
export const CI_CHECKS_QUERY = ciChecksQuery(CHECK_CONTEXTS_WITH_JOBS_FIELDS);

/**
 * `CI_CHECKS_QUERY` から、ジョブを引くための欄を除いた問い合わせ。ジョブの欄を権限で断られたときに、読み直しに使う。
 *
 * @public
 */
export const CI_CHECKS_WITHOUT_JOBS_QUERY = ciChecksQuery(
  CHECK_CONTEXTS_FIELDS,
);

const answerSchema = z.object({
  data: z.object({
    repository: z.object({ pullRequest: z.unknown() }).nullable(),
  }),
});

/**
 * `gh` で、CI が落ちた PR のチェックを読み、失敗したジョブを流し直す `GithubCiJobs` を作る。
 *
 * 認証は `gh` に任せる。流し直しには、Actions への書き込みの権限が要る。
 *
 * @param options `command` は gh の実行ファイル。`timeoutMs` と `maxStdoutBytes` は、1回の問い合わせの上限。`registry` は、止めるときのための子のプロセスの登録先。
 */
export function createGhCiJobs(options: {
  readonly command: string;
  readonly timeoutMs: number;
  readonly maxStdoutBytes: number;
  readonly registry?: ProcessRegistry;
}): GithubCiJobs {
  const run = (
    args: readonly string[],
    env: Readonly<Record<string, string>>,
  ) =>
    runCommandResult([options.command, "api", ...args], {
      cwd: privateTemp(),
      env,
      timeoutMs: options.timeoutMs,
      maxStdoutBytes: options.maxStdoutBytes,
      registry: options.registry,
    });
  return {
    async readHeadChecks(repository, number) {
      // 外から来た値は、gh に渡す前に確かめる。
      if (
        !isFullName(repository) ||
        !Number.isSafeInteger(number) ||
        number <= 0
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = repository.indexOf("/");
      const env = ghQueryEnv(process.env);
      const ask = async (query: string) => {
        const result = await run(
          [
            "graphql",
            "-f",
            `query=${query}`,
            "-f",
            `owner=${repository.slice(0, slash)}`,
            "-f",
            `name=${repository.slice(slash + 1)}`,
            // 数は `-F` で渡して、`Int` として読ませる。渡すのは、確かめた正の整数だけである。
            "-F",
            `number=${number}`,
          ],
          env,
        );
        const answer = judgeGraphql(
          result,
          usesEnvToken(env),
          new Set(["NOT_FOUND"]),
        );
        return {
          answer,
          refused: !answer.ok && isGraphqlRefusal(result, answer.failure),
        };
      };
      const first = await ask(CI_CHECKS_QUERY);
      const { answer } = first.refused
        ? await ask(CI_CHECKS_WITHOUT_JOBS_QUERY)
        : first;
      if (!answer.ok) return answer;
      const parsed = answerSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      const node = headChecksNodeSchema.safeParse(
        parsed.data.data.repository?.pullRequest,
      );
      const last = node.success ? node.data.commits.nodes[0] : undefined;
      if (!node.success || last === undefined) return { ok: true, value: null };
      return {
        ok: true,
        value: {
          state: node.data.state,
          headSha: last.commit.oid,
          ...failuresReadOf(last.commit.statusCheckRollup, first.refused),
        },
      };
    },
    async rerunFailedJobs(repository, runId) {
      // 外から来た値は、gh に渡す前に確かめる。
      if (
        !isFullName(repository) ||
        !Number.isSafeInteger(runId) ||
        runId <= 0
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const env = ghQueryEnv(process.env);
      const result = await run(
        [
          "--method",
          "POST",
          `repos/${repository}/actions/runs/${runId}/rerun-failed-jobs`,
        ],
        env,
      );
      if (result === "too_large")
        return { ok: false, failure: "gh_unexpected" };
      const answer = judgeRestText(result, usesEnvToken(env));
      return answer.kind === "failed"
        ? { ok: false, failure: answer.failure }
        : { ok: true, value: answer.kind === "text" };
    },
  };
}
