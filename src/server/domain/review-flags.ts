import type { CommitClosingRead } from "@/server/domain/closing-reference";
import { matchesGlob } from "@/server/domain/glob";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

/** コミットで変わったファイル。`A` は足した、`M` は変えた、`D` は消したファイル。 */
export type FileChange = {
  readonly status: "A" | "M" | "D";
  /** リポジトリ直下からのパス。 */
  readonly path: string;
};

/**
 * 人の確認が要る変更の種類。保存する値なので、決めた名前を変えない。
 *
 * 画面と保存のための安定した鍵で、人に見せる文は `reviewFlagReason` が返す。
 */
export const REVIEW_FLAG_KINDS = [
  "agent_instructions",
  "claude_settings",
  "mcp_config",
  "factory_config",
  "test_deleted",
  "tooling_config",
  "dependencies",
  "deploy_config",
  "infra_config",
  "migrations",
  "protected_paths",
  "ci_files",
  "closing_reference",
  "unread_commits",
] as const;

/** 人の確認が要る変更の種類。 */
export type ReviewFlagKind = (typeof REVIEW_FLAG_KINDS)[number];

// 種類ごとの、人に見せる理由。PR の本文と、止まりの事実が、この文を使う。
const REASONS: Readonly<Record<ReviewFlagKind, string>> = {
  agent_instructions: "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
  claude_settings: "Claude Code の設定（.claude/）を変えた",
  mcp_config: "MCP の設定（.mcp.json）を変えた",
  factory_config: "ファクトリーの設定（.afk-factory/）を変えた",
  test_deleted: "テストのファイルを消した",
  tooling_config: "テスト、lint、カバレッジ、型検査の設定を変えた",
  dependencies: "依存の宣言かロックファイルを変えた",
  deploy_config: "デプロイの設定を変えた",
  infra_config: "インフラの定義（Terraform、Helm、Kubernetes など）を変えた",
  migrations: "DB の migration かスキーマの定義を変えた",
  protected_paths: "protectedPaths に書いたパスを変えた",
  ci_files: "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた",
  closing_reference:
    "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる",
  unread_commits: "コミットのメッセージが長く、閉じる語をすべては読めていない",
};

/**
 * 種類の、人に見せる理由を返す。
 *
 * @param kind 人の確認が要る変更の種類。
 * @returns 日本語の理由。PR の本文に書く文と同じ。
 */
export function reviewFlagReason(kind: ReviewFlagKind): string {
  return REASONS[kind];
}

/** 人の確認が要る変更の、種類と、理由と、それに当たるパス。 */
export type ReviewFlag = {
  readonly kind: ReviewFlagKind;
  /** 人に見せる理由。種類から決まる(`reviewFlagReason`)。 */
  readonly reason: string;
  /**
   * リポジトリ直下からのパス。変わったファイルの順。
   * コミットのメッセージの印(`closing_reference`)だけは、パスの代わりに、閉じる参照(`#12`、`acme/api#3`)を持つ。
   * 読めなかった印(`unread_commits`)だけは、パスの代わりに、コミットの短い SHA を持つ。
   */
  readonly paths: readonly string[];
};

type FlagRule = {
  readonly kind: ReviewFlagKind;
  readonly patterns: readonly string[];
  /** true なら、消したファイルだけを数える。 */
  readonly deletedOnly: boolean;
};

// 依存の定義、ロックファイル、ツールの版の指定の名前。どの深さでも当たる。
const DEPENDENCY_FILE_NAMES: readonly string[] = [
  "package.json",
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "deno.json",
  "deno.lock",
  "Cargo.toml",
  "Cargo.lock",
  "go.mod",
  "go.sum",
  "pyproject.toml",
  "uv.lock",
  "poetry.lock",
  "Pipfile",
  "Pipfile.lock",
  "requirements.txt",
  "Gemfile",
  "Gemfile.lock",
  "composer.json",
  "composer.lock",
  "mise.toml",
  ".tool-versions",
];

// 人の確認が要る変更の決まり。PR の本文に、この順で並べる。
// 検証のコマンドは着手の SHA から読むが、そのコマンドが使うテストと設定は、エージェントが書き換えられるため。
// 初期設定の skill(`src/server/infrastructure/agent/factory-stage/skills/initial-setup/SKILL.md`)が、この並びの主なものを挙げる。変えるときは揃える。
const RULES: readonly FlagRule[] = [
  {
    kind: "agent_instructions",
    patterns: ["**/CLAUDE.md", "**/AGENTS.md"],
    deletedOnly: false,
  },
  {
    kind: "claude_settings",
    patterns: ["**/.claude/**"],
    deletedOnly: false,
  },
  {
    kind: "mcp_config",
    patterns: ["**/.mcp.json"],
    deletedOnly: false,
  },
  // ファクトリーが読むのは、リポジトリ直下の `.afk-factory/` だけ。
  {
    kind: "factory_config",
    patterns: [".afk-factory/**"],
    deletedOnly: false,
  },
  {
    kind: "test_deleted",
    patterns: ["**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
    deletedOnly: true,
  },
  {
    kind: "tooling_config",
    patterns: [
      "**/bunfig.toml",
      "**/.oxlintrc.json",
      "**/eslint.config.*",
      "**/.eslintrc*",
      "**/vitest.config.*",
      "**/jest.config.*",
      "**/tsconfig*.json",
      "**/biome.json",
      "**/knip.json",
    ],
    deletedOnly: false,
  },
  {
    kind: "dependencies",
    patterns: DEPENDENCY_FILE_NAMES.map((name) => `**/${name}`),
    deletedOnly: false,
  },
  {
    kind: "deploy_config",
    patterns: [
      "**/vercel.json",
      "**/netlify.toml",
      "**/fly.toml",
      "**/render.yaml",
      "**/Procfile",
      "**/Dockerfile*",
      "**/docker-compose*.yml",
      "**/docker-compose*.yaml",
      "**/compose.yml",
      "**/compose.yaml",
      "**/wrangler.toml",
      "**/wrangler.jsonc",
      "**/firebase.json",
      "**/app.yaml",
      "**/serverless.yml",
    ],
    deletedOnly: false,
  },
  {
    kind: "infra_config",
    patterns: [
      "**/*.tf",
      "**/*.tfvars",
      "**/.terraform.lock.hcl",
      "**/Chart.yaml",
      "**/values*.yaml",
      "**/kustomization.yaml",
      "**/k8s/**",
      "**/kubernetes/**",
      "**/helm/**",
    ],
    deletedOnly: false,
  },
  {
    kind: "migrations",
    patterns: [
      "**/migrations/**",
      "**/schema.prisma",
      "**/prisma/migrations/**",
      "**/drizzle/**",
      "**/db/migrate/**",
      "**/alembic/**",
    ],
    deletedOnly: false,
  },
];

/**
 * エージェントの変更のうち、人の確認が要るものを見つける。
 *
 * 印は知らせるだけで、実行を止めない。正当なテストの整理まで失敗にしないため。
 * ファイルの中身(`test.skip` や閾値の引き下げなど)は見ない。
 * CI のファイルの印は、ほかの印より先に置く。その次に、コミットのメッセージの閉じる語の印と、長すぎて読めなかった印を置く。
 * 閉じる語の印は、ファイルの変更ではなく、コミットのメッセージから決める。マージで Issue が閉じるので、同じ並びで人に見せる。
 *
 * @param changes PR ぜんたいの起点(PR を作る実行は着手のコミット、修正の実行は PR の基点)から作業ブランチの先頭までに変わったファイル。
 * @param protectedPaths リポジトリの `.afk-factory/config.json` の `protectedPaths`(glob)。
 * @param ciPaths 変わったファイルのうち、CI のファイル(`isCiFile`)のパス。変わったファイルの順。
 * @param closing PR のコミットのメッセージが、閉じる語に続けて書いた参照と、長すぎて読めなかったコミット(`commitClosingReferences`)。
 * @returns 当たるパスのある理由。CI のファイル、閉じる語の参照、読めなかったコミット、決まりの順に並ぶ。空なら印は要らない。
 */
export function reviewFlags(
  changes: readonly FileChange[],
  protectedPaths: readonly string[],
  ciPaths: readonly string[],
  closing: CommitClosingRead,
): readonly ReviewFlag[] {
  const rules: readonly FlagRule[] = [
    ...RULES,
    { kind: "protected_paths", patterns: protectedPaths, deletedOnly: false },
  ];
  const flags = rules.flatMap((rule) => {
    const paths = changes
      .filter(
        (change) =>
          (!rule.deletedOnly || change.status === "D") &&
          rule.patterns.some((pattern) => matchesGlob(pattern, change.path)),
      )
      .map((change) => change.path);
    return flagOf(rule.kind, paths);
  });
  // CI のファイルの決め方は、パスの形だけでなく mode とリンク先にもよるので、呼ぶ側が `isCiFile` で決めて渡す。
  return [
    ...flagOf("ci_files", ciPaths),
    ...flagOf("closing_reference", closing.references),
    ...flagOf(
      "unread_commits",
      closing.unread.map((sha) => sha.slice(0, SHORT_SHA_LENGTH)),
    ),
    ...flags,
  ];
}

// 当たるパスがあるときだけ、印を1つ返す。
function flagOf(
  kind: ReviewFlagKind,
  paths: readonly string[],
): readonly ReviewFlag[] {
  return paths.length === 0 ? [] : [{ kind, reason: REASONS[kind], paths }];
}
