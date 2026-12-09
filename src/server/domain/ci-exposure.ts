import { AGENT_BRANCH_PREFIXES } from "@/server/domain/run";

/**
 * 設定を読めなかったことを表す値。
 *
 * gh の REST では、GitHub が HTTP の 4xx(401 と回数の上限を除く)で答えたことを表す。権限が足りない(HTTP 403)か、見つからない(HTTP 404)ことが多い。
 * 書き込みの権限(WRITE)だけでは、secrets の一覧などを読めないことがある。
 * GraphQL で読む classic なブランチの保護のルールでは、権限がなく null で返ったか、一度に読み切れなかったことを表す。
 */
export const UNREADABLE = "unreadable";

/** 読めなかった設定のうち、リポジトリ全体の設定の種類。gh の問い合わせの種類にあたる。 */
const REPOSITORY_CI_SOURCES = [
  "actions_permissions",
  "secrets",
  "organization_secrets",
  "environments",
  "workflow_permissions",
  "branch_protection_rules",
  "branch_rulesets",
] as const;

/** 読めなかった設定のうち、Environment ごとの設定の種類。 */
const ENVIRONMENT_CI_SOURCES = [
  "environment_branch_policies",
  "environment_secrets",
] as const;

/** ワークフローのファイルを置くフォルダ。GitHub は、この直下の `*.yml` と `*.yaml` だけをワークフローとして扱う。 */
export const WORKFLOW_DIR = ".github/workflows";

/** 読めなかった設定のうち、ワークフローのファイルの種類。ファイルごとにパスを持つ。 */
export const WORKFLOW_FILES_SOURCE = "workflow_files";

/**
 * 既定のブランチのワークフローを、既定のブランチの立場(secrets と権限を持つ)で動かすきっかけ。
 *
 * ファクトリーの PR と push が、これらを起こしうる。見つかったものは、この順に並べる。
 */
const BASE_CONTEXT_TRIGGERS = [
  "pull_request_target",
  "workflow_run",
  "check_run",
  "check_suite",
  "status",
  "issue_comment",
] as const;

/**
 * ファクトリーの push と PR が、エージェントのコードごと動かすきっかけ。
 *
 * 作業のブランチの push、その PR、PR へのレビューが起こす。
 * `schedule`、`workflow_dispatch`、`issues`、`release` などは含めない。人がマージするまで、エージェントの push したコードが動かないため。
 * `BASE_CONTEXT_TRIGGERS` も、同じく起こしうる。
 */
const HEAD_CONTEXT_TRIGGERS = [
  "push",
  "pull_request",
  "pull_request_review",
  "pull_request_review_comment",
  "create",
] as const;

// エージェントの push と PR が起こしうるきっかけの全部。
const AGENT_REACHABLE_TRIGGERS: ReadonlySet<string> = new Set([
  ...HEAD_CONTEXT_TRIGGERS,
  ...BASE_CONTEXT_TRIGGERS,
]);

// 既定のブランチの立場で動くきっかけ。
type BaseContextTrigger = (typeof BASE_CONTEXT_TRIGGERS)[number];

/**
 * gh で読んだ、既定のブランチの1つのワークフローのファイル。
 *
 * `path` はリポジトリの直下からのパス。
 * `triggers` は `on` に書かれたきっかけの名前。
 * `writePermissions` は、最上位と各ジョブの `permissions` で、書き込みを許した権限の名前。重複はなく、現れた順に並ぶ。
 * 読めなければ、`triggers` が `UNREADABLE` で、`writePermissions` はない。ファイルの全体で、どちらかに決まる。
 */
export type WorkflowRead =
  | {
      readonly path: string;
      readonly triggers: readonly string[];
      readonly writePermissions: readonly string[];
    }
  | { readonly path: string; readonly triggers: typeof UNREADABLE };

type RepositoryCiSource = (typeof REPOSITORY_CI_SOURCES)[number];
type EnvironmentCiSource = (typeof ENVIRONMENT_CI_SOURCES)[number];

/**
 * CI が、エージェントの書いたコードに渡しうるもの。見つかったものの1件。
 *
 * secrets は名前だけを持つ。GitHub も値は返さない。
 * `unreadable` は、読めなかった設定(`source`)。Environment ごとの設定なら、その名前を `environment` に持ち、ほかは null。
 * `base_context_workflow` は、既定のブランチの立場で動くきっかけ(`trigger`)を持つワークフロー(`path`)。
 * `workflow_write_permissions` は、書き込みの権限(`permissions`)を許し、エージェントのコードを動かしうるきっかけを持つワークフロー(`path`)。権限の名前を `permissions` に持つ。
 * ワークフローのファイルを読めなかったときは、`source` が `workflow_files` で、そのパス(フォルダごと読めなければ `WORKFLOW_DIR`)を `path` に持つ。
 */
export type CiFinding =
  | { readonly kind: "repository_secret"; readonly name: string }
  | { readonly kind: "organization_secret"; readonly name: string }
  | {
      readonly kind: "environment_secret";
      readonly environment: string;
      readonly name: string;
    }
  | { readonly kind: "token_write" }
  | { readonly kind: "can_approve_reviews" }
  | {
      readonly kind: "unreadable";
      readonly source: RepositoryCiSource;
      readonly environment: null;
    }
  | {
      readonly kind: "unreadable";
      readonly source: EnvironmentCiSource;
      readonly environment: string;
    }
  | {
      readonly kind: "base_context_workflow";
      readonly path: string;
      readonly trigger: BaseContextTrigger;
    }
  | {
      readonly kind: "workflow_write_permissions";
      readonly path: string;
      readonly permissions: readonly string[];
    }
  | {
      readonly kind: "unreadable";
      readonly source: typeof WORKFLOW_FILES_SOURCE;
      readonly environment: null;
      readonly path: string;
    };

/**
 * Environment の、使えるブランチの絞り方(GitHub の `deployment_branch_policy`)。
 *
 * null は絞っていないこと。`protectedBranches` は保護したブランチだけ、`customBranchPolicies` は名前で絞ることを表す。
 */
export type DeploymentBranchPolicy = {
  readonly protectedBranches: boolean;
  readonly customBranchPolicies: boolean;
} | null;

/** 名前で絞るときの名前の1つ。`tag` の種類の名前は、ブランチには効かない。 */
export type BranchPolicyName = {
  readonly name: string;
  readonly type: "branch" | "tag";
};

// エージェントのブランチが Environment を使えるか。`UNREADABLE` は、名前の絞り方を読めなかったこと。
type EnvironmentRestriction = "restricted" | "unrestricted" | typeof UNREADABLE;

/**
 * gh で読んだ Environment。
 *
 * エージェントのブランチが使えないもの(`restricted`)は、secrets を読まない。
 * ほかは secrets の名前を持つ。読めなければ `UNREADABLE`。
 */
export type CiEnvironment =
  | { readonly name: string; readonly restriction: "restricted" }
  | {
      readonly name: string;
      readonly restriction: "unrestricted" | typeof UNREADABLE;
      readonly secrets: readonly string[] | typeof UNREADABLE;
    };

// `GITHUB_TOKEN` の既定の権限が write か(`tokenWrite`)と、ワークフローに PR の承認を許しているか。
type WorkflowPermissions = {
  readonly tokenWrite: boolean;
  readonly canApproveReviews: boolean;
};

/**
 * gh で読んだ、リポジトリの CI の設定。
 *
 * Actions が無効なら、ほかは読まない。読めなかった設定は `UNREADABLE`。
 * `organizationSecrets` は、owner が組織でなければ null。
 * `branchProtection` は、保護したブランチだけに絞った Environment があるときだけ読み、なければ null。
 * `workflows` は、既定のブランチの `WORKFLOW_DIR` の直下のワークフロー。フォルダごと読めなければ `UNREADABLE`。
 */
export type CiSettings =
  | { readonly actionsEnabled: false }
  | {
      readonly actionsEnabled: true | typeof UNREADABLE;
      readonly repositorySecrets: readonly string[] | typeof UNREADABLE;
      readonly organizationSecrets:
        readonly string[] | typeof UNREADABLE | null;
      readonly environments: readonly CiEnvironment[] | typeof UNREADABLE;
      readonly branchProtection: BranchProtection | null;
      readonly workflowPermissions: WorkflowPermissions | typeof UNREADABLE;
      readonly workflows: readonly WorkflowRead[] | typeof UNREADABLE;
    };

// ブランチの名前のワイルドカードの文字。GitHub の名前の絞り方は fnmatch の形で、`*`、`?`、`[` を使う。
const WILDCARD = /[*?[]/;

/**
 * Environment の、名前で絞るときの名前の一覧を、読む必要があるかを返す。
 *
 * @param policy Environment の、使えるブランチの絞り方。
 */
export function needsBranchPolicyNames(
  policy: DeploymentBranchPolicy,
): boolean {
  return (
    policy !== null && !policy.protectedBranches && policy.customBranchPolicies
  );
}

// fnmatch のメタ文字。GitHub は、ブランチの保護の名前の形を、Ruby の `File.fnmatch` で照らす。
const FNMATCH_META = /[*?[{\\]/;

/**
 * ブランチの保護の名前の形(classic なルールの `pattern`)が、エージェントのブランチに当たりうるかを、控えめに答える。
 *
 * fnmatch を正確には照らさない。当たらないと言い切れるときだけ false を返す。
 * 最初のメタ文字(`*`、`?`、`[`、`{`、`\`)の前までを、文字どおりの部分とする。
 * メタ文字がなければ、名前の形が、エージェントのブランチの名前の始まり(`AGENT_BRANCH_PREFIXES`)のどれかで始まるときだけ、当たりうる。
 * メタ文字があれば、文字どおりの部分と名前の始まりが、短い方の長さまで同じなら、当たりうる。文字どおりの部分が空(`*`)なら、いつも当たりうる。
 * GitHub では `*` は `/` に当たらないが、見ない。誤って当たりうるとしても、PR の本文の CI の節に、多めに書くだけで済むため。
 * 大文字と小文字は区別しない。GitHub が区別するかは書かれていないので、当たりうる側に倒す。
 *
 * @param pattern classic なブランチの保護のルールの、名前の形。
 */
export function couldMatchAgentBranch(pattern: string): boolean {
  return couldMatchPrefixes(pattern, AGENT_BRANCH_PREFIXES);
}

// 名前の形が、与えた名前の始まりのどれかに当たりうるかを、`couldMatchAgentBranch` の決まりで答える。
function couldMatchPrefixes(
  pattern: string,
  prefixes: readonly string[],
): boolean {
  const meta = pattern.search(FNMATCH_META);
  const literal = (
    meta === -1 ? pattern : pattern.slice(0, meta)
  ).toLowerCase();
  return prefixes.some((prefix) =>
    meta === -1
      ? literal.startsWith(prefix)
      : literal.startsWith(prefix) || prefix.startsWith(literal),
  );
}

/** ruleset の対象が、すべてのブランチであることを表す名前の形。条件のない ruleset も、これとして読む。 */
export const RULESET_ALL_BRANCHES = "~ALL";

// ruleset の対象が、既定のブランチであることを表す名前の形。エージェントは既定のブランチに push しない。
const RULESET_DEFAULT_BRANCH = "~default_branch";

// ruleset の名前の形の、ブランチの ref の前置き。
const BRANCH_REF_PREFIX = "refs/heads/";

/**
 * ruleset の対象の名前の形(`conditions.ref_name.include` の1つ)が、エージェントのブランチに当たりうるかを、控えめに答える。
 *
 * GitHub は、名前の形を、`refs/heads/feature/afk-12` のような完全な ref に照らす。
 * 大文字と小文字は区別せず、当たりうる側に倒す。
 * `~ALL` は当たりうる。`~DEFAULT_BRANCH` は当たらない。ほかの `~` で始まる名前は、意味を知らないので当たりうる。
 * `refs/heads/` で始まれば、外してから、`couldMatchAgentBranch` で答える。
 * ほかは、ブランチの名前だけの形としても、完全な ref の形(`refs/heads/` に名前の始まりを続けたもの)としても、当たりうるかを見る。
 * `refs/**` や `refs/heads*` のように、`refs/heads/` を外せない形が、見落とされないようにするため。
 *
 * @param pattern ruleset の対象の名前の形。
 */
export function rulesetCouldMatchAgentBranch(pattern: string): boolean {
  const lower = pattern.toLowerCase();
  if (lower === RULESET_DEFAULT_BRANCH) return false;
  if (lower.startsWith("~")) return true;
  if (lower.startsWith(BRANCH_REF_PREFIX)) {
    return couldMatchAgentBranch(lower.slice(BRANCH_REF_PREFIX.length));
  }
  return (
    couldMatchAgentBranch(lower) ||
    couldMatchPrefixes(
      lower,
      AGENT_BRANCH_PREFIXES.map((prefix) => `${BRANCH_REF_PREFIX}${prefix}`),
    )
  );
}

/**
 * リポジトリのブランチの保護。保護したブランチだけに絞った Environment を、エージェントのブランチが使えるかを決めるために読む。
 *
 * `classicPatterns` は、classic なブランチの保護のルールの名前の形。
 * `rulesetPatterns` は、ブランチを対象にした、無効でない ruleset の、対象の名前の形。除く形は持たない。
 * 読めなければ `UNREADABLE`。
 */
export type BranchProtection = {
  readonly classicPatterns: readonly string[] | typeof UNREADABLE;
  readonly rulesetPatterns: readonly string[] | typeof UNREADABLE;
};

/**
 * 保護したブランチだけに絞った Environment を、エージェントのブランチが使えないと言い切れるかを返す。
 *
 * 次のすべてが成り立つときだけ、使えないとする。
 * classic な保護のルールが1つ以上ある。GitHub は、ルールが1つもなければ、すべてのブランチに使わせるため。ruleset だけでは数えない。
 * classic なルールの名前の形が、どれもエージェントのブランチに当たりえない。
 * ruleset の対象の名前の形が、どれもエージェントのブランチに当たりえない。ruleset が保護に数えられるかは書かれていないので、数える側に倒す。
 * どちらかを読めなければ、使えるとする。
 *
 * @param protection リポジトリのブランチの保護。
 */
export function excludesAgentBranches(protection: BranchProtection): boolean {
  const { classicPatterns, rulesetPatterns } = protection;
  if (classicPatterns === UNREADABLE || rulesetPatterns === UNREADABLE) {
    return false;
  }
  return (
    classicPatterns.length > 0 &&
    !classicPatterns.some(couldMatchAgentBranch) &&
    !rulesetPatterns.some(rulesetCouldMatchAgentBranch)
  );
}

/**
 * Environment の絞り方が、保護したブランチだけかを返す。そのときだけ、リポジトリのブランチの保護を読む。
 *
 * @param policy Environment の、使えるブランチの絞り方。
 */
export function needsBranchProtection(policy: DeploymentBranchPolicy): boolean {
  return policy?.protectedBranches === true;
}

/**
 * エージェントのブランチが、Environment を使えるかを決める。
 *
 * 絞り方がなければ、使える。
 * 保護したブランチだけなら、ブランチの保護が、エージェントのブランチを外していると言い切れるときだけ、使えない(`excludesAgentBranches`)。
 * ブランチの保護を読んでいなければ、使えるとみなす。
 * 名前で絞るときは、すべての名前が、ワイルドカードを含まない `branch` の種類なら、使えない。
 * ワイルドカードを含む名前があれば、エージェントのブランチに当たるかを判断せず、使えるとみなす。
 * 名前の一覧が空なら、使えない。GitHub は、どのブランチも許さないため。
 * `tag` の種類の名前は、ブランチには効かないので、数えない。
 * どちらの種類でもない絞り方と、両方の種類が同時に立つ絞り方は、使えるとみなす。
 *
 * @param policy Environment の、使えるブランチの絞り方。
 * @param names 名前で絞るときの名前の一覧。読めなければ `UNREADABLE`。名前で絞らないときは、何を渡しても見ない。
 * @param protection リポジトリのブランチの保護。保護したブランチだけに絞るときだけ見る。読んでいなければ null。
 * @returns 使えなければ `restricted`、使えれば `unrestricted`、名前を読めずに決められなければ `UNREADABLE`。
 */
export function environmentRestriction(
  policy: DeploymentBranchPolicy,
  names: readonly BranchPolicyName[] | typeof UNREADABLE,
  protection: BranchProtection | null,
): EnvironmentRestriction {
  if (policy === null) return "unrestricted";
  // 2つが同時に立つ答えは、GitHub が受け付けない。読み違えたときに安全側へ倒すため、使えるとみなす。
  if (policy.protectedBranches && policy.customBranchPolicies) {
    return "unrestricted";
  }
  if (policy.protectedBranches) {
    return protection !== null && excludesAgentBranches(protection)
      ? "restricted"
      : "unrestricted";
  }
  if (!policy.customBranchPolicies) return "unrestricted";
  if (names === UNREADABLE) return UNREADABLE;
  return names.every(
    (policyName) =>
      policyName.type === "tag" || !WILDCARD.test(policyName.name),
  )
    ? "restricted"
    : "unrestricted";
}

function unreadable(source: RepositoryCiSource): CiFinding {
  return { kind: "unreadable", source, environment: null };
}

function secretFindings(
  names: readonly string[] | typeof UNREADABLE,
  source: RepositoryCiSource,
  toFinding: (name: string) => CiFinding,
): CiFinding[] {
  return names === UNREADABLE ? [unreadable(source)] : names.map(toFinding);
}

function environmentFindings(environment: CiEnvironment): CiFinding[] {
  if (environment.restriction === "restricted") return [];
  const { name, secrets } = environment;
  const findings: CiFinding[] =
    environment.restriction === UNREADABLE
      ? [
          {
            kind: "unreadable",
            source: "environment_branch_policies",
            environment: name,
          },
        ]
      : [];
  if (secrets === UNREADABLE) {
    findings.push({
      kind: "unreadable",
      source: "environment_secrets",
      environment: name,
    });
    return findings;
  }
  return [
    ...findings,
    ...secrets.map((secret): CiFinding => ({
      kind: "environment_secret",
      environment: name,
      name: secret,
    })),
  ];
}

// 読めなかったブランチの保護。読んでいなければ、何も出さない。
function protectionFindings(protection: BranchProtection | null): CiFinding[] {
  if (protection === null) return [];
  return [
    ...(protection.classicPatterns === UNREADABLE
      ? [unreadable("branch_protection_rules")]
      : []),
    ...(protection.rulesetPatterns === UNREADABLE
      ? [unreadable("branch_rulesets")]
      : []),
  ];
}

function workflowFindings(permissions: WorkflowPermissions): CiFinding[] {
  const findings: CiFinding[] = [];
  if (permissions.tokenWrite) findings.push({ kind: "token_write" });
  if (permissions.canApproveReviews) {
    findings.push({ kind: "can_approve_reviews" });
  }
  return findings;
}

function unreadableWorkflow(path: string): CiFinding {
  return {
    kind: "unreadable",
    source: WORKFLOW_FILES_SOURCE,
    environment: null,
    path,
  };
}

// 1つのワークフローの見つかったもの。きっかけは `BASE_CONTEXT_TRIGGERS` の順に並べ、書き込みの権限は最後に置く。
function workflowFileFindings(workflow: WorkflowRead): CiFinding[] {
  const { path } = workflow;
  if (workflow.triggers === UNREADABLE) return [unreadableWorkflow(path)];
  const { triggers, writePermissions } = workflow;
  const findings: CiFinding[] = BASE_CONTEXT_TRIGGERS.filter((trigger) =>
    triggers.includes(trigger),
  ).map((trigger) => ({ kind: "base_context_workflow", path, trigger }));
  if (
    writePermissions.length > 0 &&
    triggers.some((trigger) => AGENT_REACHABLE_TRIGGERS.has(trigger))
  ) {
    findings.push({
      kind: "workflow_write_permissions",
      path,
      permissions: writePermissions,
    });
  }
  return findings;
}

/**
 * CI の設定から、エージェントのコードに渡しうるものを並べる。一覧が空なら安全である。
 *
 * Actions が無効なら、ほかの設定によらず安全とする。
 * ワークフローのファイルがなくても、安全とはみなさない。エージェントが足せるため。
 * Dependabot の secrets は見ない。push で動くワークフローには渡らないため。
 * 並びは、リポジトリ、組織、ブランチの保護、Environment の secrets、`GITHUB_TOKEN`、ワークフローの順。読めなかった設定は、その場所に並ぶ。
 * 1つのワークフローの中では、既定のブランチの立場で動くきっかけ、書き込みの権限の順に並ぶ。
 * 書き込みの権限は、`GITHUB_TOKEN` の既定の権限が読み取りでも、並べる。ワークフローが自分で許せるため。
 *
 * @param settings gh で読んだ設定。
 * @returns 見つかったもの。
 */
export function judgeCiExposure(settings: CiSettings): CiFinding[] {
  if (settings.actionsEnabled === false) return [];
  const { organizationSecrets, environments, workflowPermissions } = settings;
  return [
    ...(settings.actionsEnabled === UNREADABLE
      ? [unreadable("actions_permissions")]
      : []),
    ...secretFindings(settings.repositorySecrets, "secrets", (name) => ({
      kind: "repository_secret",
      name,
    })),
    ...(organizationSecrets === null
      ? []
      : secretFindings(organizationSecrets, "organization_secrets", (name) => ({
          kind: "organization_secret",
          name,
        }))),
    ...protectionFindings(settings.branchProtection),
    ...(environments === UNREADABLE
      ? [unreadable("environments")]
      : environments.flatMap(environmentFindings)),
    ...(workflowPermissions === UNREADABLE
      ? [unreadable("workflow_permissions")]
      : workflowFindings(workflowPermissions)),
    ...(settings.workflows === UNREADABLE
      ? [unreadableWorkflow(WORKFLOW_DIR)]
      : settings.workflows.flatMap(workflowFileFindings)),
  ];
}

// コメントで動くきっかけ。PR への会話のコメント、レビューのコメント、レビューが、ワークフローを起こす。
// コメントの文は、これらのワークフローが読むので、ファクトリーが書く本文が、ワークフローに届きうる。
const COMMENT_TRIGGERS: readonly string[] = [
  "issue_comment",
  "pull_request_review_comment",
  "pull_request_review",
];

/**
 * ワークフローが、ファクトリーのコメントで動くかを決める。既定のブランチの分と、PR の先頭のコミットの分に、それぞれ使う。
 *
 * - `comment_workflow`: コメントで動くワークフローが1つ以上ある
 * - `unreadable`: 読めなかったワークフローがある(フォルダごと読めなかった場合を含む)
 * - `clear`: どのワークフローも、コメントで動かない
 *
 * コメントで動くものが見つかれば、読めなかったものがあっても `comment_workflow` を返す。
 * きっかけの名前は、大文字と小文字を区別せずに照らす。
 * ワークフローがなければ `clear` を返す。Actions が無効かは見ない。無効でも、有効にされうるため。
 * ワークフローを読む処理は、CI の設定の確かめ(`judgeCiExposure`)と同じものを使う(`readWorkflows`)。
 *
 * @param workflows gh で読んだ、1つの版のワークフロー。フォルダごと読めなければ `UNREADABLE`。
 */
export function judgeCommentWorkflows(
  workflows: readonly WorkflowRead[] | typeof UNREADABLE,
): "clear" | "comment_workflow" | "unreadable" {
  if (workflows === UNREADABLE) return "unreadable";
  const reads = workflows.map((workflow) =>
    workflow.triggers === UNREADABLE
      ? UNREADABLE
      : workflow.triggers.some((trigger) =>
          COMMENT_TRIGGERS.includes(trigger.toLowerCase()),
        ),
  );
  if (reads.includes(true)) return "comment_workflow";
  return reads.includes(UNREADABLE) ? "unreadable" : "clear";
}

/** `judgeCommentWorkflows` の答え。 */
type CommentWorkflowVerdict = ReturnType<typeof judgeCommentWorkflows>;

/**
 * 複数の版のワークフローの答えから、いちばん厳しいものを選ぶ。
 *
 * 厳しい順は、`comment_workflow`、`unreadable`、`clear` である。
 * 既定のブランチと、PR の先頭のコミットのように、どちらでコメントが動くか決められないときに使う。
 * 答えがなければ `clear` を返す。
 *
 * @param verdicts `judgeCommentWorkflows` の答えの並び。
 */
export function strictestCommentVerdict(
  verdicts: readonly CommentWorkflowVerdict[],
): CommentWorkflowVerdict {
  if (verdicts.includes("comment_workflow")) return "comment_workflow";
  return verdicts.includes("unreadable") ? "unreadable" : "clear";
}
