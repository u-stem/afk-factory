import { isFreshAnswer } from "@/server/domain/github-cache";
import { AGENT_BRANCH_PREFIXES } from "@/server/domain/run";

/**
 * 設定を読めなかったことを表す値。
 *
 * gh の REST では、GitHub が HTTP の 4xx(401 と回数の上限を除く)で答えたことを表す。権限が足りない(HTTP 403)か、見つからない(HTTP 404)ことが多い。
 * 書き込みの権限(WRITE)だけでは、secrets の一覧などを読めないことがある。
 * GraphQL で読む classic なブランチの保護のルールでは、権限がなく null で返ったか、一度に読み切れなかったことを表す。
 */
export const UNREADABLE = "unreadable";

/** 読めなかった設定のうち、リポジトリ全体の設定の種類。gh の問い合わせの種類にあたる。DB から読み戻した値の確かめにも使う。 */
export const REPOSITORY_CI_SOURCES = [
  "actions_permissions",
  "secrets",
  "organization_secrets",
  "environments",
  "workflow_permissions",
  "branch_protection_rules",
  "branch_rulesets",
] as const;

/** 読めなかった設定のうち、Environment ごとの設定の種類。DB から読み戻した値の確かめにも使う。 */
export const ENVIRONMENT_CI_SOURCES = [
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
 * ファクトリーの PR と push が、これらを起こしうる。見つかったものは、この順に並べる。DB から読み戻した値の確かめにも使う。
 */
export const BASE_CONTEXT_TRIGGERS = [
  "pull_request_target",
  "workflow_run",
  "check_run",
  "check_suite",
  "status",
  "issue_comment",
] as const;

// 既定のブランチの立場で動くきっかけ。
type BaseContextTrigger = (typeof BASE_CONTEXT_TRIGGERS)[number];

/**
 * gh で読んだ、既定のブランチの1つのワークフローのファイル。
 *
 * `path` はリポジトリの直下からのパス。`triggers` は `on` に書かれたきっかけの名前。読めなければ `UNREADABLE`。
 */
export type WorkflowRead = {
  readonly path: string;
  readonly triggers: readonly string[] | typeof UNREADABLE;
};

type RepositoryCiSource = (typeof REPOSITORY_CI_SOURCES)[number];
type EnvironmentCiSource = (typeof ENVIRONMENT_CI_SOURCES)[number];

/**
 * CI が、エージェントの書いたコードに渡しうるもの。見つかったものの1件。
 *
 * secrets は名前だけを持つ。GitHub も値は返さない。
 * `unreadable` は、読めなかった設定(`source`)。Environment ごとの設定なら、その名前を `environment` に持ち、ほかは null。
 * `base_context_workflow` は、既定のブランチの立場で動くきっかけ(`trigger`)を持つワークフロー(`path`)。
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
 * GitHub では `*` は `/` に当たらないが、見ない。誤って当たりうるとしても、人が受け入れれば進めるため。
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

// 1つのワークフローの見つかったもの。きっかけは `BASE_CONTEXT_TRIGGERS` の順に並べる。
function workflowFileFindings(workflow: WorkflowRead): CiFinding[] {
  const { path, triggers } = workflow;
  if (triggers === UNREADABLE) return [unreadableWorkflow(path)];
  return BASE_CONTEXT_TRIGGERS.filter((trigger) =>
    triggers.includes(trigger),
  ).map((trigger) => ({ kind: "base_context_workflow", path, trigger }));
}

/**
 * CI の設定から、エージェントのコードに渡しうるものを並べる。一覧が空なら安全である。
 *
 * Actions が無効なら、ほかの設定によらず安全とする。
 * ワークフローのファイルがなくても、安全とはみなさない。エージェントが足せるため。
 * Dependabot の secrets は見ない。push で動くワークフローには渡らないため。
 * 並びは、リポジトリ、組織、ブランチの保護、Environment の secrets、`GITHUB_TOKEN`、ワークフローの順。読めなかった設定は、その場所に並ぶ。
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

/**
 * 最後に CI の状態を調べた結果と、調べた時刻。
 *
 * `actionsEnabled` は、Actions が有効だったか。無効なら、CI のファイルの変更でも止めない(`holdsCiFiles`)。
 */
export type CiExposureCheck = {
  readonly findings: readonly CiFinding[];
  readonly checkedAt: Date;
  readonly actionsEnabled: boolean;
};

/** 人が選べる進め方。`accept` は止めずに進める、`hold_ci_files` はワークフローの変更だけ止める。DB から読み戻した値の確かめにも使う。 */
export const CI_ACCEPTANCE_CHOICES = ["accept", "hold_ci_files"] as const;

/** 人が選んだ進め方。 */
export type CiAcceptanceChoice = (typeof CI_ACCEPTANCE_CHOICES)[number];

/** 人が受け入れた記録。`accepted` は、受け入れたときに見せた、見つかったもの。`choice` は選んだ進め方。 */
export type CiAcceptance = {
  readonly accepted: readonly CiFinding[];
  readonly decidedAt: Date;
  readonly choice: CiAcceptanceChoice;
};

// CI の状態。`unchecked` はまだ調べていないこと、`safe` は見つかったものがないこと、
// `accepted` は見つかったものが最新の受け入れにすべて含まれ、その選び方が「止めずに進める」であること、
// `held` は同じく含まれ、選び方が「ワークフローの変更だけ止める」であること、`needs_decision` は含まれないものがあることを表す。
type CiExposureState =
  "unchecked" | "safe" | "accepted" | "held" | "needs_decision";

// 見つかったものを比べる鍵。種類と名前で比べる。値は持たないので、値が変わったことは分からない。
// 読めなかったワークフローのファイルは、パスも含める。受け入れの後に、別のファイルが読めなくなったら、新しい判断を求めるため。
// ほかの鍵は変えない(記録した受け入れの鍵を変えないため)。
function findingKey(finding: CiFinding): string {
  switch (finding.kind) {
    case "repository_secret":
    case "organization_secret":
      return JSON.stringify([finding.kind, finding.name]);
    case "environment_secret":
      return JSON.stringify([finding.kind, finding.environment, finding.name]);
    case "base_context_workflow":
      return JSON.stringify([finding.kind, finding.path, finding.trigger]);
    case "unreadable":
      return finding.source === WORKFLOW_FILES_SOURCE
        ? JSON.stringify([
            finding.kind,
            finding.source,
            finding.environment,
            finding.path,
          ])
        : JSON.stringify([finding.kind, finding.source, finding.environment]);
    case "token_write":
    case "can_approve_reviews":
      return finding.kind;
  }
}

/**
 * 見つかったものの集まりを見分ける鍵を作る。
 *
 * 並びと重なりには依らない。同じ集まりなら、同じ鍵になる。
 * 受け入れの画面が、見せた集まりと今の集まりが同じかを確かめるために使う(調べた時刻は、確かめ直すたびに変わるため使えない)。
 *
 * @param findings 見つかったもの。
 * @returns 集まりの鍵。見つかったものがなければ `"[]"`。
 */
export function ciFindingsKey(findings: readonly CiFinding[]): string {
  return JSON.stringify([...new Set(findings.map(findingKey))].sort());
}

/**
 * 最後に調べた結果と、最新の受け入れから、CI の状態を決める。
 *
 * 減っただけなら、選び直しを求めない。受け入れの後に、受け入れていないものが増えたら、判断を求める。
 *
 * @param check 最後に調べた結果。まだ調べていなければ null。
 * @param acceptance そのリポジトリの最新の受け入れ。なければ null。
 * @returns 5つの状態のどれか。
 */
export function ciExposureState(
  check: CiExposureCheck | null,
  acceptance: CiAcceptance | null,
): CiExposureState {
  if (check === null) return "unchecked";
  if (check.findings.length === 0) return "safe";
  if (acceptance === null) return "needs_decision";
  const accepted = new Set(acceptance.accepted.map(findingKey));
  return check.findings.every((finding) => accepted.has(findingKey(finding)))
    ? acceptance.choice === "hold_ci_files"
      ? "held"
      : "accepted"
    : "needs_decision";
}

/**
 * 着手の前の確かめで、記録した結果を使い、GitHub に問い合わせずに済ませてよいかを返す。
 *
 * 使い回すのは、安全か受け入れ済みか止めて進めていると分かった、`GITHUB_CACHE_MAX_AGE_MS` より新しい結果だけ。
 * 判断の要る結果は、確かめ直すとき(着手できない印の間隔)に、必ず問い合わせるため。
 *
 * @param check 最後に調べた結果。まだ調べていなければ null。
 * @param acceptance そのリポジトリの最新の受け入れ。なければ null。
 * @param now 今の時刻。
 */
export function reusableCiExposure(
  check: CiExposureCheck | null,
  acceptance: CiAcceptance | null,
  now: Date,
): boolean {
  if (check === null) return false;
  const state = ciExposureState(check, acceptance);
  return (
    (state === "safe" || state === "accepted" || state === "held") &&
    isFreshAnswer(check.checkedAt, now)
  );
}

/**
 * push する差分が CI のファイルに触れたときに、止めるかを答える。
 *
 * 止めないのは、Actions が無効だったときと、人が「止めずに進める」を選び、今の見つかったものがその受け入れに含まれるとき(`accepted`)だけである。
 * 安全なリポジトリでも止める。安全の判定は `GITHUB_TOKEN` の既定の権限しか見ず、ワークフローの `permissions:` で権限を得られるため。
 * まだ調べていなければ、止める。
 *
 * @param check 最後に調べた結果。まだ調べていなければ null。
 * @param acceptance そのリポジトリの最新の受け入れ。なければ null。
 */
export function holdsCiFiles(
  check: CiExposureCheck | null,
  acceptance: CiAcceptance | null,
): boolean {
  if (check !== null && !check.actionsEnabled) return false;
  return ciExposureState(check, acceptance) !== "accepted";
}

/**
 * 画面に出す CI の状態。
 *
 * `findings` は、最後に調べたときの見つかったもの。`findingsKey` は、その集まりの鍵(`ciFindingsKey`)で、調べていなければ空の集まりの鍵。
 * `acceptedAt` は、最新の受け入れの時刻で、なければ null。
 */
export type CiExposureView = {
  readonly state: CiExposureState;
  readonly findings: readonly CiFinding[];
  readonly findingsKey: string;
  readonly checkedAt: Date | null;
  readonly acceptedAt: Date | null;
};

/**
 * 最後に調べた結果と最新の受け入れから、画面に出す CI の状態を作る。
 *
 * @param check 最後に調べた結果。まだ調べていなければ null。
 * @param acceptance そのリポジトリの最新の受け入れ。なければ null。
 * @returns 状態、見つかったものとその鍵、調べた時刻、受け入れた時刻。
 */
export function ciExposureView(
  check: CiExposureCheck | null,
  acceptance: CiAcceptance | null,
): CiExposureView {
  const findings = check?.findings ?? [];
  return {
    state: ciExposureState(check, acceptance),
    findings,
    findingsKey: ciFindingsKey(findings),
    checkedAt: check?.checkedAt ?? null,
    acceptedAt: acceptance?.decidedAt ?? null,
  };
}

// 受け入れを見分けるための、リポジトリの ID と名前。
type AcceptanceOwner = {
  readonly fullName: string;
  readonly githubId: string | null;
};

// 両方が GitHub の ID を持てば、ID で見分ける。どちらかが持たなければ、大文字と小文字を区別せずに名前で見分ける。
// 登録済みのリポジトリの見分け方(docs/ui/products.md の「リポジトリの登録」)と同じにする。
function sameOwner(
  repository: AcceptanceOwner,
  acceptance: AcceptanceOwner,
): boolean {
  if (repository.githubId !== null && acceptance.githubId !== null) {
    return repository.githubId === acceptance.githubId;
  }
  return (
    repository.fullName.toLowerCase() === acceptance.fullName.toLowerCase()
  );
}

/**
 * 1つのプロダクトの受け入れから、そのリポジトリの最新の受け入れを選ぶ。
 *
 * @param repository リポジトリの ID と正式な名前。
 * @param acceptances 同じプロダクトの受け入れ。古い順(受け入れた時刻、同じなら ID の順)に並べて渡す。
 * @returns 最も新しい、そのリポジトリの受け入れ。なければ undefined。
 */
export function latestAcceptance<T extends AcceptanceOwner>(
  repository: AcceptanceOwner,
  acceptances: readonly T[],
): T | undefined {
  return acceptances.findLast((acceptance) =>
    sameOwner(repository, acceptance),
  );
}
