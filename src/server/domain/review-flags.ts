import type { CommitClosingRead } from "@/server/domain/closing-reference";
import { CONFIG_DIR, FORMER_CONFIG_DIR } from "@/server/domain/config-rules";
import { matchesGlob } from "@/server/domain/glob";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

/** コミットで変わったファイル。`A` は足した、`M` は変えた、`D` は消したファイル。 */
export type FileChange = {
  readonly status: "A" | "M" | "D";
  /** リポジトリ直下からのパス。 */
  readonly path: string;
  /**
   * 消した行の数。数えていないときは省く。バイナリで git が数えなかったときは null。
   * 書き換えたテストの一覧(`changedTestFiles`)と、再レビューを省く判断(`changesOnlyDocsAndTests`)が読む。省くか null なら、消した行があるものとして扱う。
   */
  readonly deleted?: number | null;
};

/**
 * 注意が必要な変更の種類。保存する値なので、決めた名前を変えない。
 *
 * 画面と保存のための安定した鍵で、人に見せる文は `reviewFlagReason` が返す。
 */
export const REVIEW_FLAG_KINDS = [
  "agent_instructions",
  "claude_settings",
  "mcp_config",
  "implicit_commands",
  "factory_config",
  "test_deleted",
  "test_skipped",
  "test_unread",
  "hidden_characters",
  "contents_unread",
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

/** 注意が必要な変更の種類。 */
export type ReviewFlagKind = (typeof REVIEW_FLAG_KINDS)[number];

// 種類ごとの、人に見せる理由。PR の本文と、止まりの事実が、この文を使う。
const REASONS: Readonly<Record<ReviewFlagKind, string>> = {
  agent_instructions: "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
  claude_settings: "Claude Code の設定（.claude/）を変えた",
  mcp_config: "MCP の設定（.mcp.json）を変えた",
  implicit_commands:
    "フォルダを開く、依存を入れる、コミットするなどの操作だけで、コマンドを動かせる設定（.vscode/、.husky/、.npmrc など）を変えた",
  factory_config: `ファクトリーの設定（${CONFIG_DIR}/）を変えた`,
  test_deleted: "テストのファイルを消した",
  test_skipped:
    "テストを飛ばす書き方（`.skip`、`.only`、`.todo`、`xit` など）を追加した",
  test_unread: "テストのファイルを読めず、飛ばす書き方を確認していない",
  hidden_characters:
    "画面に出ない文字（ゼロ幅の文字、異体字選択子など）を追加した",
  contents_unread:
    "差分で中身を確認できないファイルを変えた（バイナリとして扱われたコードなど）",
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
 * @param kind 注意が必要な変更の種類。
 * @returns 日本語の理由。PR の本文に書く文と同じ。
 */
export function reviewFlagReason(kind: ReviewFlagKind): string {
  return REASONS[kind];
}

// 種類の短い名前。画面の表の行の名前(`src/shared/metrics-text.ts` の `CHANGE_FLAG_KIND_LABELS`)と同じ。
// サーバーは shared を import しないので写してある。テストが突き合わせる。
const LABELS = {
  agent_instructions: "エージェント指示",
  claude_settings: "Claude 設定",
  mcp_config: "MCP 設定",
  implicit_commands: "自動で動く設定",
  factory_config: "ファクトリー設定",
  test_deleted: "テスト削除",
  test_skipped: "テスト飛ばし",
  test_unread: "テスト未確認",
  hidden_characters: "見えない文字",
  contents_unread: "中身未確認",
  tooling_config: "ツール設定",
  dependencies: "依存",
  deploy_config: "デプロイ設定",
  infra_config: "インフラ定義",
  migrations: "マイグレーション",
  protected_paths: "保護パス",
  ci_files: "CI",
  closing_reference: "閉じる語",
  unread_commits: "未読コミット",
} as const satisfies Record<ReviewFlagKind, string>;

/**
 * 種類の、人に見せる短い名前を返す。画面と CLI の1行と、監査の頼みが使う。
 *
 * @param kind 注意が必要な変更の種類。
 * @returns 名詞の短い名前。
 */
export function reviewFlagLabel(kind: ReviewFlagKind): string {
  return LABELS[kind];
}

/** 注意が必要な変更の、種類と、理由と、それに当たるパス。 */
export type ReviewFlag = {
  readonly kind: ReviewFlagKind;
  /** 人に見せる理由。種類から決まる(`reviewFlagReason`)。 */
  readonly reason: string;
  /**
   * リポジトリ直下からのパス。変わったファイルの順。
   * コミットのメッセージの印(`closing_reference`)だけは、パスの代わりに、閉じる参照(`#12`、`acme/api#3`)を持つ。
   * 読めなかった印(`unread_commits`)だけは、パスの代わりに、コミットの短い SHA を持つ。
   * 飛ばす書き方の印(`test_skipped`)は、その書き方を足したテストのファイルのパスを持つ。
   * 読めなかった印(`test_unread`)は、足した行を確かめられなかったテストのファイルのパスを持つ。
   * 見えない文字の印(`hidden_characters`)は、それを足したファイルか、名前に持つ新しいファイルのパスを持つ。
   */
  readonly paths: readonly string[];
};

type FlagRule = {
  readonly kind: ReviewFlagKind;
  readonly patterns: readonly string[];
  /** 数える変わり方。ここにない変わり方のファイルは数えない。 */
  readonly statuses: readonly FileChange["status"][];
  /** あれば、このパスのファイルだけを数える。中身を読んだ呼ぶ側が決めたパス。 */
  readonly onlyPaths?: ReadonlySet<string>;
  /**
   * パスの大文字と小文字を区別しないか。省くと、区別する。
   *
   * macOS のファイルシステムは区別しないので、`.VSCode/tasks.json` も、道具が読む。コマンドを動かせる設定だけに使う。
   */
  readonly ignoresCase?: true;
};

// パスが、決まりの glob のどれかに当たるか。
function matchesRule(
  { patterns, ignoresCase }: Pick<FlagRule, "patterns" | "ignoresCase">,
  path: string,
): boolean {
  const fold = (text: string) => (ignoresCase ? text.toLowerCase() : text);
  return patterns.some((pattern) => matchesGlob(fold(pattern), fold(path)));
}

// 消した行があるか。数えていないか、数えられなかったときは、あるものとして扱う。
function lostLines(change: FileChange): boolean {
  return change.deleted !== 0;
}

// すべての変わり方。
const ANY_STATUS: readonly FileChange["status"][] = ["A", "M", "D"];

const E2E_TEST_PATTERN = "**/*.e2e.*";

// テストのファイルのパス。消した印(`test_deleted`)と、飛ばす書き方の印と、書き換えたテストの一覧が、同じ形で決める。
const TEST_FILE_PATTERNS: readonly string[] = [
  "**/*.test.*",
  "**/*.spec.*",
  E2E_TEST_PATTERN,
  "**/__tests__/**",
];

/**
 * テストのファイルの中身を読んで確かめた結果。パスは、リポジトリ直下からの、変わったファイルのパスである。
 */
export type TestScan = {
  /** テストを飛ばす書き方の行を足したファイル。 */
  readonly skipped: readonly string[];
  /** 足した行を確かめられなかったファイル。大きすぎるか、git が読めなかったか、読む数の上限を超えた。 */
  readonly unread: readonly string[];
};

/** 中身を読んだファイルがない結果。 */
export const NO_TEST_SCAN: TestScan = { skipped: [], unread: [] };

/**
 * 変更の中身が、差分を読む人に見えるかを確かめた結果。パスは、リポジトリ直下からの、変わったファイルのパスである。
 */
export type ContentScan = {
  /** 描いても見えない文字を足したファイルと、名前に持つ新しいファイル。 */
  readonly hidden: readonly string[];
  /** 文として差分に出るはずなのに、中身を差分で確かめられなかったファイル。git がバイナリとして扱ったか、差分を読めなかった。 */
  readonly unread: readonly string[];
};

/** 当たるファイルがない結果。 */
export const NO_CONTENT_SCAN: ContentScan = { hidden: [], unread: [] };

/**
 * パスが、テストのファイルの形か答える。
 *
 * @param path リポジトリ直下からのパス。
 */
export function isTestFile(path: string): boolean {
  return TEST_FILE_PATTERNS.some((pattern) => matchesGlob(pattern, path));
}

/**
 * パスが、検証が流すとみなせるテストのファイルか答える。
 *
 * 画面を通すテスト(`.e2e.`)は、検証のコマンドに入れず、CI だけで流すリポジトリがあるので、除く。
 *
 * @param path リポジトリ直下からのパス。
 */
export function isCheckedTestFile(path: string): boolean {
  return isTestFile(path) && !matchesGlob(E2E_TEST_PATTERN, path);
}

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

// 注意が必要な変更の決まり。PR の本文に、この順で並べる。
// 検証のコマンドは着手の SHA から読むが、そのコマンドが使うテストと設定は、エージェントが書き換えられるため。
// 初期設定の skill(`src/server/infrastructure/agent/factory-stage/skills/initial-setup/SKILL.md`)が、この並びの主なものを挙げる。変えるときは揃える。
const RULES: readonly FlagRule[] = [
  {
    kind: "agent_instructions",
    patterns: ["**/CLAUDE.md", "**/AGENTS.md"],
    statuses: ANY_STATUS,
  },
  {
    kind: "claude_settings",
    patterns: ["**/.claude/**"],
    statuses: ANY_STATUS,
    ignoresCase: true,
  },
  {
    kind: "mcp_config",
    patterns: ["**/.mcp.json"],
    statuses: ANY_STATUS,
    ignoresCase: true,
  },
  // 盗んだログインで広がるワームが、開いた人の手元で動くように植え込む設定。
  // 名前だけで決める。中身に、動かすコマンドがあるかは見ない。
  {
    kind: "implicit_commands",
    patterns: [
      // エディタとエージェントが、フォルダを開くと読むもの
      "**/.vscode/**",
      "**/*.code-workspace",
      "**/.zed/**",
      "**/.cursor/**",
      "**/.windsurf/**",
      "**/.gemini/**",
      "**/.codex/**",
      "**/.devcontainer/**",
      "**/.devcontainer.json",
      // コミットや push で動く、git のフック
      "**/.husky/**",
      "**/.githooks/**",
      "**/.pre-commit-config.yaml",
      "**/.lefthook/**",
      "**/.lefthook-local/**",
      ...["lefthook", ".lefthook", "lefthook-local", ".lefthook-local"].flatMap(
        (name) =>
          ["yml", "yaml", "toml", "json", "jsonc"].map(
            (type) => `**/${name}.${type}`,
          ),
      ),
      // フォルダに入ると動くもの。`mise.toml` は、道具の版の指定として、依存(`dependencies`)にも数える
      "**/.envrc",
      "**/mise.toml",
      "**/.mise.toml",
      "**/mise.*.toml",
      "**/.mise.*.toml",
      "**/.mise/**",
      "**/mise/config*.toml",
      "**/mise/conf.d/**",
      // 依存を入れると動くもの
      "**/.npmrc",
      "**/.yarnrc",
      "**/.yarnrc.yml",
      "**/.yarn/releases/**",
      "**/.yarn/plugins/**",
      "**/.pnpmfile.*",
    ],
    statuses: ANY_STATUS,
    ignoresCase: true,
  },
  // ファクトリーが読むのは、リポジトリ直下の、設定のフォルダだけ。前の名前のものも読む。
  {
    kind: "factory_config",
    patterns: [`${CONFIG_DIR}/**`, `${FORMER_CONFIG_DIR}/**`],
    statuses: ANY_STATUS,
  },
  {
    kind: "test_deleted",
    patterns: TEST_FILE_PATTERNS,
    statuses: ["D"],
  },
  // 飛ばす書き方を足したかは、中身を読む呼ぶ側が決める。ここでは、足した行を持てるファイル(足したか変えたテスト)だけに絞る。
  {
    kind: "test_skipped",
    patterns: TEST_FILE_PATTERNS,
    statuses: ["A", "M"],
  },
  // 中身を読めず、足した行を確かめられなかったファイル。飛ばす書き方がないとは言えないので、知らせる。
  {
    kind: "test_unread",
    patterns: TEST_FILE_PATTERNS,
    statuses: ["A", "M"],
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
    statuses: ANY_STATUS,
  },
  {
    kind: "dependencies",
    patterns: DEPENDENCY_FILE_NAMES.map((name) => `**/${name}`),
    statuses: ANY_STATUS,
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
    statuses: ANY_STATUS,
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
    statuses: ANY_STATUS,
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
    statuses: ANY_STATUS,
  },
];

/**
 * 変わったファイルのうち、既存のテストの行を書き換えたか消したファイルのパスを返す。
 *
 * 足したテストのファイルと、行を足しただけのファイルは、期待を書き換えたことにならないので、含まない。
 * 機能を変えれば、たいてい書き換えるので、注意が必要な変更の印にはしない。
 * 本文に、変えたテストの節を頼むとき(`prTextPrompt`)に、ファクトリーが決めた事実として渡す。
 *
 * @param changes 変わったファイル。
 * @returns 変えた(`M`)テストのファイルのパス。変わったファイルの順。
 */
export function changedTestFiles(
  changes: readonly FileChange[],
): readonly string[] {
  return changes
    .filter(
      (change) =>
        change.status === "M" && lostLines(change) && isTestFile(change.path),
    )
    .map((change) => change.path);
}

/**
 * 変えたファイルのパスだけから、置き場で決まる印の種類を選ぶ。レビューの観点を選ぶのに使う。
 *
 * 変わり方か中身で決まる印(テストの削除と書き換えなど)は、パスだけでは決められないので、含めない。
 *
 * @param paths 変えたファイルのパス。
 * @returns 当たる印の種類。
 */
export function touchedFlagKinds(
  paths: readonly string[],
): ReadonlySet<ReviewFlagKind> {
  return new Set(
    RULES.filter(
      (rule) =>
        rule.patterns !== TEST_FILE_PATTERNS &&
        paths.some((path) => matchesRule(rule, path)),
    ).map(({ kind }) => kind),
  );
}

/**
 * エージェントの変更のうち、注意が必要なものを見つける。
 *
 * 印は知らせるだけで、実行を止めない。正当なテストの整理まで失敗にしないため。
 * ファイルの中身は、テストを飛ばす書き方を足したか(`test_skipped`)と、差分を読む人に見えるか(`hidden_characters`、`contents_unread`)だけを見る。見るのは呼ぶ側で、足した行から決めたパスを渡す(`addsSkipMarker`、`filesAddingHidden`)。
 * 閾値の引き下げなど、ほかの中身は見ない。
 * CI のファイルの印は、ほかの印より先に置く。その次に、差分を読む人に見えない変更の印、コミットのメッセージの閉じる語の印、長すぎて読めなかった印の順に置く。
 * 閉じる語の印は、ファイルの変更ではなく、コミットのメッセージから決める。マージで Issue が閉じるので、同じ並びで人に見せる。
 *
 * @param changes PR ぜんたいの起点(PR を作る実行は着手のコミット、修正の実行は PR の基点、既定のブランチを取り込んだ実行は取り込んだ先頭)から作業ブランチの先頭までに変わったファイル。
 * @param protectedPaths リポジトリの `.afktory/config.json` の `protectedPaths`(glob)。
 * @param ciPaths 変わったファイルのうち、CI のファイル(`isCiFile`)のパス。変わったファイルの順。
 * @param closing PR のコミットのメッセージが、閉じる語に続けて書いた参照と、長すぎて読めなかったコミット(`commitClosingReferences`)。
 * @param testScan 変わったテストのファイルの中身を、呼ぶ側が読んで確かめた結果(`TestScan`)。飛ばす書き方を足したファイルと、確かめられなかったファイルのパスである。
 * @param contentScan 変更の中身が、差分を読む人に見えるかを、呼ぶ側が確かめた結果(`ContentScan`)。
 * @returns 当たるパスのある理由。CI のファイル、見えない変更、閉じる語の参照、読めなかったコミット、決まりの順に並ぶ。空なら印は要らない。
 */
export function reviewFlags(
  changes: readonly FileChange[],
  protectedPaths: readonly string[],
  ciPaths: readonly string[],
  closing: CommitClosingRead,
  testScan: TestScan,
  contentScan: ContentScan,
): readonly ReviewFlag[] {
  const onlyPaths: Partial<Record<ReviewFlagKind, ReadonlySet<string>>> = {
    test_skipped: new Set(testScan.skipped),
    test_unread: new Set(testScan.unread),
  };
  const rules: readonly FlagRule[] = [
    ...RULES.map((rule) => {
      const only = onlyPaths[rule.kind];
      return only === undefined ? rule : { ...rule, onlyPaths: only };
    }),
    {
      kind: "protected_paths",
      patterns: protectedPaths,
      statuses: ANY_STATUS,
    },
  ];
  const flags = rules.flatMap((rule) => {
    const paths = changes
      .filter(
        (change) =>
          rule.statuses.includes(change.status) &&
          (rule.onlyPaths === undefined || rule.onlyPaths.has(change.path)) &&
          matchesRule(rule, change.path),
      )
      .map((change) => change.path);
    return flagOf(rule.kind, paths);
  });
  // CI のファイルの決め方は、パスの形だけでなく mode とリンク先にもよるので、呼ぶ側が `isCiFile` で決めて渡す。
  return [
    ...flagOf("ci_files", ciPaths),
    ...flagOf("hidden_characters", contentScan.hidden),
    ...flagOf("contents_unread", contentScan.unread),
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
