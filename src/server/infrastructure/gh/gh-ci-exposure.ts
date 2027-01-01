import { z } from "zod";

import type { CiExposureSource } from "@/server/application/ports/ci-exposure-source";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import {
  type BranchPolicyName,
  type BranchProtection,
  type CiEnvironment,
  type CiSettings,
  type DeploymentBranchPolicy,
  environmentRestriction,
  needsBranchPolicyNames,
  needsBranchProtection,
  RULESET_ALL_BRANCHES,
  UNREADABLE,
} from "@/server/domain/ci-exposure";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  type GraphqlCall,
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import {
  judgeRest,
  type RestAnswer,
} from "@/server/infrastructure/gh/gh-rest-outcome";
import { readWorkflows } from "@/server/infrastructure/gh/gh-workflow-files";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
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

/**
 * classic なブランチの保護のルールを、名前の形だけ読む問い合わせ。
 *
 * GitHub の1ページの上限の100件までを、1回で読む。
 *
 * @public
 */
export const PROTECTION_RULES_QUERY =
  "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { branchProtectionRules(first: 100) { totalCount nodes { pattern } } } }";

// 権限がなければ、GitHub は `FORBIDDEN` の誤りを添えて、リポジトリかルールの一覧を null で返す。読めなかったものにする。
// 見つからない(`NOT_FOUND`)ときも、リポジトリが null で返るので、読めなかったものになる。
// 誤りがすべて `FORBIDDEN` か `NOT_FOUND` なら、`data` が残っていても読めなかったものにする。一部しか読めていない恐れがあるため。
// ほかの種類の誤りが1つでも混ざれば、どちらの形にも当たらず、形が違うものとして失敗にする。
// 読めないルールは、一覧に null で混ざる。返ったルールが `totalCount` より少なければ、101件以上あるか、読めないルールがあるので、読めなかったものにする。
const protectionRulesSchema = z.union([
  z
    .object({
      errors: z
        .array(z.object({ type: z.enum(["FORBIDDEN", "NOT_FOUND"]) }))
        .min(1),
    })
    .transform((): typeof UNREADABLE => UNREADABLE),
  z
    .object({
      errors: z.array(z.unknown()).max(0).optional(),
      data: z.object({
        repository: z
          .object({
            branchProtectionRules: z
              .object({
                totalCount: z.number(),
                nodes: z.array(z.object({ pattern: z.string() }).nullable()),
              })
              .nullable(),
          })
          .nullable(),
      }),
    })
    .transform(({ data }): readonly string[] | typeof UNREADABLE => {
      const rules = data.repository?.branchProtectionRules ?? null;
      if (rules === null) return UNREADABLE;
      const patterns = rules.nodes.flatMap((node) =>
        node === null ? [] : [node.pattern],
      );
      return patterns.length < rules.totalCount ? UNREADABLE : patterns;
    }),
]);

const NON_BRANCH_RULESET_TARGETS: readonly string[] = [
  "tag",
  "push",
  "repository",
];

// ruleset の一覧の、`--slurp` の形(ページの配列)。各ページは ruleset の配列である。
// 数えないのは、ブランチに効かないと分かっている対象(`tag`、`push`、`repository`)と、無効な ruleset だけ。
// `target` のない答えと、知らない種類は、ブランチに効くかもしれないので数える。GitHub が種類を足しても、見落とさないため。
// 評価だけ(`evaluate`)の ruleset も数える。保護に数えられるかは書かれていないので、数える側に倒すため。
const rulesetPagesSchema = z
  .array(
    z.array(
      z.object({
        id: z.number(),
        target: z.string().optional(),
        enforcement: z.string(),
      }),
    ),
  )
  .min(1)
  .transform((pages) =>
    pages
      .flat()
      .filter(
        (ruleset) =>
          !NON_BRANCH_RULESET_TARGETS.includes(ruleset.target ?? "branch") &&
          ruleset.enforcement !== "disabled",
      )
      .map((ruleset) => ruleset.id),
  );

// 1つの ruleset の、対象の名前の形。除く形(`exclude`)は見ない。除かれるブランチがあっても、当たりうる側に倒すため。
// 条件(`conditions`)か、名前の条件(`ref_name`)がなければ、すべてのブランチを対象にするものとして読む。
// 名前の形は、そのまま返す。`refs/heads/` の扱いは、domain の照合が受け持つ。
const rulesetSchema = z
  .object({
    conditions: z
      .object({
        ref_name: z.object({ include: z.array(z.string()) }).nullish(),
      })
      .nullish(),
  })
  .transform(
    ({ conditions }) => conditions?.ref_name?.include ?? [RULESET_ALL_BRANCHES],
  );

// 名前で絞らない Environment の、名前の一覧の代わり。`environmentRestriction` は、名前で絞らないときは見ない。
const NO_NAMES: Read<readonly BranchPolicyName[]> = { ok: true, value: [] };

// 保護したブランチだけに絞った Environment がないときの、ブランチの保護の代わり。読まない。
const NO_PROTECTION: GithubAnswer<BranchProtection | null> = {
  ok: true,
  value: null,
};

// Environment の一覧と、読んだブランチの保護。ブランチの保護は、保護したブランチだけに絞った Environment がなければ null。
type EnvironmentsRead = {
  readonly environments: readonly CiEnvironment[] | typeof UNREADABLE;
  readonly branchProtection: BranchProtection | null;
};

const UNREADABLE_ENVIRONMENTS: EnvironmentsRead = {
  environments: UNREADABLE,
  branchProtection: null,
};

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

// classic なブランチの保護のルールの名前の形を、GraphQL で読む。名前は、保存した正式な表記(`owner/name`)だけが来る。
async function readProtectionRules(
  graphql: GraphqlCall,
  fullName: string,
): Promise<Read<readonly string[]>> {
  const slash = fullName.indexOf("/");
  const answer = await graphql(PROTECTION_RULES_QUERY, {
    owner: fullName.slice(0, slash),
    name: fullName.slice(slash + 1),
  });
  if (!answer.ok) return answer;
  const parsed = protectionRulesSchema.safeParse(answer.body);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, failure: "gh_unexpected" };
}

// 数える ruleset の、対象の名前の形を読む。一覧の後に、中身を1つずつ読む。数が多いと、2つ目の回数の上限に当たりやすいため。
// 一覧か、どれか1つの中身を読めなければ、ruleset を読めなかったものにする。
async function readRulesets(
  call: RestCall,
  base: string,
): Promise<Read<readonly string[]>> {
  const listed = await readOne(
    call,
    `${base}/rulesets${PER_PAGE}`,
    true,
    rulesetPagesSchema,
  );
  if (!listed.ok) return listed;
  if (listed.value === UNREADABLE) return { ok: true, value: UNREADABLE };
  const patterns: string[] = [];
  for (const id of listed.value) {
    const read = await readOne(
      call,
      `${base}/rulesets/${id}`,
      false,
      rulesetSchema,
    );
    if (!read.ok) return read;
    if (read.value === UNREADABLE) return { ok: true, value: UNREADABLE };
    patterns.push(...read.value);
  }
  return { ok: true, value: patterns };
}

/**
 * リポジトリのブランチの保護を読む。保護したブランチだけに絞った Environment を、エージェントのブランチが使えるかを決めるため。
 *
 * classic なルールを GraphQL で先に読み、続けて ruleset を REST で読む。
 * 権限がないか、読み切れなかったものは、読めなかったもの(`UNREADABLE`)として値に載せる。
 * 1つでも問い合わせられなければ、その失敗の種類を返す。答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param fullName `owner/name`。保存した正式な表記だけが来る。
 * @param call 1回の REST の問い合わせ。
 * @param graphql 1回の GraphQL の問い合わせ。
 * @returns 読んだブランチの保護か、失敗の種類。
 */
export async function readBranchProtection(
  fullName: string,
  call: RestCall,
  graphql: GraphqlCall,
): Promise<GithubAnswer<BranchProtection>> {
  const classicPatterns = await readProtectionRules(graphql, fullName);
  if (!classicPatterns.ok) return classicPatterns;
  const rulesetPatterns = await readRulesets(call, `repos/${fullName}`);
  if (!rulesetPatterns.ok) return rulesetPatterns;
  return {
    ok: true,
    value: {
      classicPatterns: classicPatterns.value,
      rulesetPatterns: rulesetPatterns.value,
    },
  };
}

// 1つの Environment を読む。名前で絞るときだけ名前を読み、エージェントのブランチが使えるときだけ secrets を読む。
// 保護したブランチだけに絞るときは、読んだブランチの保護(`protection`)で決める。
// Environment の名前は、URL の部品として符号化する。
async function readEnvironment(
  call: RestCall,
  base: string,
  environment: {
    readonly name: string;
    readonly policy: DeploymentBranchPolicy;
  },
  protection: BranchProtection | null,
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
  const restriction = environmentRestriction(
    environment.policy,
    names.value,
    protection,
  );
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
  graphql: GraphqlCall,
  fullName: string,
  base: string,
): Promise<GithubAnswer<EnvironmentsRead>> {
  const listed = await readOne(
    call,
    `${base}/environments${PER_PAGE}`,
    true,
    environmentPagesSchema,
  );
  if (!listed.ok) return listed;
  if (listed.value === UNREADABLE) {
    return { ok: true, value: UNREADABLE_ENVIRONMENTS };
  }
  // ブランチの保護は、1回の確かめで1回だけ読み、保護したブランチだけに絞ったすべての Environment で使う。
  const protection = listed.value.some((environment) =>
    needsBranchProtection(environment.policy),
  )
    ? await readBranchProtection(fullName, call, graphql)
    : NO_PROTECTION;
  if (!protection.ok) return protection;
  // 1つずつ読む。Environment ごとに gh を最大2回動かすので、数が多いと2つ目の回数の上限に当たりやすいため。
  const environments: CiEnvironment[] = [];
  for (const environment of listed.value) {
    const read = await readEnvironment(
      call,
      base,
      environment,
      protection.value,
    );
    if (!read.ok) return read;
    environments.push(read.value);
  }
  return {
    ok: true,
    value: { environments, branchProtection: protection.value },
  };
}

/**
 * リポジトリの CI の設定を、gh の問い合わせで読む。
 *
 * 最初に Actions が有効かを読み、無効なら、ほかは読まない。有効か読めなければ、ほかも読む。
 * ほかの設定は、種類ごとに同時に読む。ただし、Environment は1つずつ読む。1つでも問い合わせられなければ、その失敗の種類を返す。
 * 保護したブランチだけに絞った Environment があれば、ブランチの保護も1回だけ読む(`readBranchProtection`)。
 * 既定のブランチのワークフローも読む(`readWorkflows`)。
 * 権限が足りないか見つからない設定は、読めなかったもの(`UNREADABLE`)として値に載せる。
 * 答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param fullName `owner/name`。保存した正式な表記だけが来る。
 * @param call 1回の REST の問い合わせ。`createGhCiExposure` が gh を動かす関数を渡し、small のテストは偽の関数を渡す。
 * @param graphql 1回の GraphQL の問い合わせ。`call` と同じく渡す。
 * @returns 読んだ設定か、失敗の種類。
 */
export async function readCiSettings(
  fullName: string,
  call: RestCall,
  graphql: GraphqlCall,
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
  const [
    repositorySecrets,
    organizationSecrets,
    environments,
    workflow,
    workflows,
  ] = await Promise.all([
    readOne(
      call,
      `${base}/actions/secrets${PER_PAGE}`,
      true,
      secretPagesSchema,
    ),
    readOrganizationSecrets(call, base),
    readEnvironments(call, graphql, fullName, base),
    readOne(
      call,
      `${base}/actions/permissions/workflow`,
      false,
      workflowSchema,
    ),
    readWorkflows(fullName, graphql),
  ]);
  if (!repositorySecrets.ok) return repositorySecrets;
  if (!organizationSecrets.ok) return organizationSecrets;
  if (!environments.ok) return environments;
  if (!workflow.ok) return workflow;
  if (!workflows.ok) return workflows;
  return {
    ok: true,
    value: {
      actionsEnabled,
      repositorySecrets: repositorySecrets.value,
      organizationSecrets: organizationSecrets.value,
      environments: environments.value.environments,
      branchProtection: environments.value.branchProtection,
      workflowPermissions: workflow.value,
      workflows: workflows.value,
    },
  };
}

/**
 * `gh api` の REST と GraphQL で、リポジトリの CI の設定を読む `CiExposureSource` を作る。
 *
 * 一覧は `--paginate --slurp` で、すべてのページを1回の gh で読む。gh が、ページの本文を1つの配列にまとめる。
 * GraphQL の変数は `-f` で文字列のまま渡す。`-F` は `@` で始まる値をファイルとして読むため。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 読むだけの短い呼び出しなので、サーバーが止まっても止めずに、gh が自分で終わるのを待つ。
 * 答えの見分けは、REST は `judgeRest`、GraphQL は `judgeGraphql` が受け持つ。
 *
 * @param options `command` は実行する gh のパスか名前。`timeoutMs` は、1回の gh を諦めるまでのミリ秒。
 *   どちらも `main.ts` が既定を渡し、テストは偽の gh と短い時間を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns CI の設定を読む ports。
 */
export function createGhCiExposure(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
}): CiExposureSource {
  // gh を1回動かし、結果と、環境変数のトークンを渡したかを返す。
  async function runGh(args: readonly string[]) {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult([options.command, ...args], {
      cwd: privateTemp(),
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
    });
    return { result, envToken: usesEnvToken(env) };
  }
  const call: RestCall = async (path, paginate) => {
    const pages = paginate ? ["--paginate", "--slurp"] : [];
    const { result, envToken } = await runGh(["api", path, ...pages]);
    return judgeRest(result, envToken);
  };
  const graphql: GraphqlCall = async (query, variables, answerTypes) => {
    const fields = Object.entries(variables).flatMap(([key, value]) => [
      "-f",
      `${key}=${value}`,
    ]);
    const { result, envToken } = await runGh([
      "api",
      "graphql",
      "-f",
      `query=${query}`,
      ...fields,
    ]);
    return judgeGraphql(result, envToken, answerTypes);
  };
  return {
    read: (fullName) => readCiSettings(fullName, call, graphql),
  };
}
