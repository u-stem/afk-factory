import { tmpdir } from "node:os";

import { z } from "zod";

import type { CiExposureSource } from "@/server/application/ports/ci-exposure-source";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import {
  type BranchPolicyName,
  type CiEnvironment,
  type CiSettings,
  type DeploymentBranchPolicy,
  environmentRestriction,
  needsBranchPolicyNames,
  UNREADABLE,
} from "@/server/domain/ci-exposure";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import { usesEnvToken } from "@/server/infrastructure/gh/gh-outcome";
import {
  judgeRest,
  type RestAnswer,
} from "@/server/infrastructure/gh/gh-rest-outcome";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 1回の REST の問い合わせ。`paginate` が真なら、すべてのページを読み、ページの本文の配列にして返させる。
type RestCall = (path: string, paginate: boolean) => Promise<RestAnswer>;

// 読んだ値。読めなかった設定は `UNREADABLE`。問い合わせられなければ、失敗の種類。
type Read<T> = GithubAnswer<T | typeof UNREADABLE>;

// 一覧の1ページに並べる数。GitHub の上限の 100 にし、問い合わせの回数を減らす。
const PER_PAGE = "?per_page=100";

const actionsSchema = z
  .object({ enabled: z.boolean() })
  .transform((answer) => answer.enabled);

// owner の種類は、GitHub の `User` と `Organization` だけを受ける。ほかの値は、個人とみなさず、形が違うものとして失敗にする。
const ownerSchema = z
  .object({ owner: z.object({ type: z.enum(["User", "Organization"]) }) })
  .transform((answer) => answer.owner.type === "Organization");

// `--slurp` は、ページごとの本文を配列にまとめる。ページは1つ以上あり、一覧のキーは空でも必ずある。
// どちらかが欠けた答えは、何もないものとして読まず、形が違うものとして失敗にする。
// secrets の一覧は、リポジトリ、組織、Environment で同じ形。
const secretPagesSchema = z
  .array(
    z.object({
      secrets: z.array(z.object({ name: z.string() })),
    }),
  )
  .min(1)
  .transform((pages) =>
    pages.flatMap((page) => page.secrets.map((secret) => secret.name)),
  );

const environmentPagesSchema = z
  .array(
    z.object({
      environments: z.array(
        z.object({
          name: z.string(),
          deployment_branch_policy: z
            .object({
              protected_branches: z.boolean(),
              custom_branch_policies: z.boolean(),
            })
            .nullable(),
        }),
      ),
    }),
  )
  .min(1)
  .transform((pages) =>
    pages.flatMap((page) =>
      page.environments.map(
        ({
          name,
          deployment_branch_policy: policy,
        }): {
          readonly name: string;
          readonly policy: DeploymentBranchPolicy;
        } => ({
          name,
          policy:
            policy === null
              ? null
              : {
                  protectedBranches: policy.protected_branches,
                  customBranchPolicies: policy.custom_branch_policies,
                },
        }),
      ),
    ),
  );

// `type` のない名前は、ブランチの名前として読む。`type` を返さない GitHub の答えもあるため。
const branchPolicyPagesSchema = z
  .array(
    z.object({
      branch_policies: z.array(
        z.object({
          name: z.string(),
          type: z.enum(["branch", "tag"]).default("branch"),
        }),
      ),
    }),
  )
  .min(1)
  .transform((pages) =>
    pages.flatMap((page) =>
      page.branch_policies.map((policy): BranchPolicyName => ({
        name: policy.name,
        type: policy.type,
      })),
    ),
  );

const workflowSchema = z
  .object({
    default_workflow_permissions: z.enum(["read", "write"]),
    can_approve_pull_request_reviews: z.boolean(),
  })
  .transform((answer) => ({
    tokenWrite: answer.default_workflow_permissions === "write",
    canApproveReviews: answer.can_approve_pull_request_reviews,
  }));

// 名前で絞らない Environment の、名前の一覧の代わり。`environmentRestriction` は、名前で絞らないときは見ない。
const NO_NAMES: Read<readonly BranchPolicyName[]> = { ok: true, value: [] };

async function readOne<T>(
  call: RestCall,
  path: string,
  paginate: boolean,
  schema: z.ZodType<T>,
): Promise<Read<T>> {
  const answer = await call(path, paginate);
  if (answer.kind === "failed") return { ok: false, failure: answer.failure };
  if (answer.kind === "unreadable") return { ok: true, value: UNREADABLE };
  const parsed = schema.safeParse(answer.body);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, failure: "gh_unexpected" };
}

// 組織の secrets は、owner が組織のときだけ読む。owner の種類を読めなければ、組織の secrets を読めなかったものとする。
async function readOrganizationSecrets(
  call: RestCall,
  base: string,
): Promise<Read<readonly string[] | null>> {
  const organization = await readOne(call, base, false, ownerSchema);
  if (!organization.ok) return organization;
  if (organization.value === UNREADABLE) {
    return { ok: true, value: UNREADABLE };
  }
  if (!organization.value) return { ok: true, value: null };
  return readOne(
    call,
    `${base}/actions/organization-secrets${PER_PAGE}`,
    true,
    secretPagesSchema,
  );
}

// 1つの Environment を読む。名前で絞るときだけ名前を読み、エージェントのブランチが使えるときだけ secrets を読む。
// Environment の名前は、URL の部品として符号化する。
async function readEnvironment(
  call: RestCall,
  base: string,
  environment: {
    readonly name: string;
    readonly policy: DeploymentBranchPolicy;
  },
): Promise<GithubAnswer<CiEnvironment>> {
  const path = `${base}/environments/${encodeURIComponent(environment.name)}`;
  const names = needsBranchPolicyNames(environment.policy)
    ? await readOne(
        call,
        `${path}/deployment-branch-policies${PER_PAGE}`,
        true,
        branchPolicyPagesSchema,
      )
    : NO_NAMES;
  if (!names.ok) return names;
  const restriction = environmentRestriction(environment.policy, names.value);
  if (restriction === "restricted") {
    return { ok: true, value: { name: environment.name, restriction } };
  }
  const secrets = await readOne(
    call,
    `${path}/secrets${PER_PAGE}`,
    true,
    secretPagesSchema,
  );
  if (!secrets.ok) return secrets;
  return {
    ok: true,
    value: { name: environment.name, restriction, secrets: secrets.value },
  };
}

async function readEnvironments(
  call: RestCall,
  base: string,
): Promise<Read<readonly CiEnvironment[]>> {
  const listed = await readOne(
    call,
    `${base}/environments${PER_PAGE}`,
    true,
    environmentPagesSchema,
  );
  if (!listed.ok) return listed;
  if (listed.value === UNREADABLE) return { ok: true, value: UNREADABLE };
  // 1つずつ読む。Environment ごとに gh を最大2回動かすので、数が多いと2つ目の回数の上限に当たりやすいため。
  const environments: CiEnvironment[] = [];
  for (const environment of listed.value) {
    const read = await readEnvironment(call, base, environment);
    if (!read.ok) return read;
    environments.push(read.value);
  }
  return { ok: true, value: environments };
}

/**
 * リポジトリの CI の設定を、gh の REST の問い合わせで読む。
 *
 * 最初に Actions が有効かを読み、無効なら、ほかは読まない。有効か読めなければ、ほかも読む。
 * ほかの設定は、種類ごとに同時に読む。ただし、Environment は1つずつ読む。1つでも問い合わせられなければ、その失敗の種類を返す。
 * 権限が足りないか見つからない設定は、読めなかったもの(`UNREADABLE`)として値に載せる。
 * 答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param fullName `owner/name`。保存した正式な表記だけが来る。
 * @param call 1回の REST の問い合わせ。`createGhCiExposure` が gh を動かす関数を渡し、small のテストは偽の関数を渡す。
 * @returns 読んだ設定か、失敗の種類。
 */
export async function readCiSettings(
  fullName: string,
  call: RestCall,
): Promise<GithubAnswer<CiSettings>> {
  const base = `repos/${fullName}`;
  const actions = await readOne(
    call,
    `${base}/actions/permissions`,
    false,
    actionsSchema,
  );
  if (!actions.ok) return actions;
  const actionsEnabled = actions.value;
  if (actionsEnabled === false) {
    return { ok: true, value: { actionsEnabled: false } };
  }
  const [repositorySecrets, organizationSecrets, environments, workflow] =
    await Promise.all([
      readOne(
        call,
        `${base}/actions/secrets${PER_PAGE}`,
        true,
        secretPagesSchema,
      ),
      readOrganizationSecrets(call, base),
      readEnvironments(call, base),
      readOne(
        call,
        `${base}/actions/permissions/workflow`,
        false,
        workflowSchema,
      ),
    ]);
  if (!repositorySecrets.ok) return repositorySecrets;
  if (!organizationSecrets.ok) return organizationSecrets;
  if (!environments.ok) return environments;
  if (!workflow.ok) return workflow;
  return {
    ok: true,
    value: {
      actionsEnabled,
      repositorySecrets: repositorySecrets.value,
      organizationSecrets: organizationSecrets.value,
      environments: environments.value,
      workflowPermissions: workflow.value,
    },
  };
}

/**
 * `gh api` の REST で、リポジトリの CI の設定を読む `CiExposureSource` を作る。
 *
 * 一覧は `--paginate --slurp` で、すべてのページを1回の gh で読む。gh が、ページの本文を1つの配列にまとめる。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 読むだけの短い呼び出しなので、サーバーが止まっても止めずに、gh が自分で終わるのを待つ。
 * 答えの見分けは `judgeRest` が受け持つ。
 *
 * @param options `command` は実行する gh のパスか名前。`timeoutMs` は、1回の gh を諦めるまでのミリ秒。
 *   どちらも `main.ts` が既定を渡し、テストは偽の gh と短い時間を渡す。
 * @returns CI の設定を読む ports。
 */
export function createGhCiExposure(options: {
  readonly command: string;
  readonly timeoutMs: number;
}): CiExposureSource {
  const call: RestCall = async (path, paginate) => {
    const env = ghQueryEnv(process.env);
    const pages = paginate ? ["--paginate", "--slurp"] : [];
    return judgeRest(
      await runCommandResult([options.command, "api", path, ...pages], {
        cwd: tmpdir(),
        env,
        timeoutMs: options.timeoutMs,
      }),
      usesEnvToken(env),
    );
  };
  return { read: (fullName) => readCiSettings(fullName, call) };
}
