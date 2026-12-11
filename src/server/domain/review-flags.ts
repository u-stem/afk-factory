import type { CommitClosingRead } from "@/server/domain/closing-reference";
import { matchesGlob } from "@/server/domain/glob";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

/** コミットで変わったファイル。`A` は足した、`M` は変えた、`D` は消したファイル。 */
export type FileChange = {
  readonly status: "A" | "M" | "D";
  /** リポジトリ直下からのパス。 */
  readonly path: string;
};

/** 人の確認が要る変更の、理由と、それに当たるパス。 */
export type ReviewFlag = {
  readonly reason: string;
  /**
   * リポジトリ直下からのパス。変わったファイルの順。
   * コミットのメッセージの印(`CLOSING_REFERENCE_REASON`)だけは、パスの代わりに、閉じる参照(`#12`、`acme/api#3`)を持つ。
   * 読めなかった印(`UNREAD_REASON`)だけは、パスの代わりに、コミットの短い SHA を持つ。
   */
  readonly paths: readonly string[];
};

type FlagRule = {
  readonly reason: string;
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
    reason: "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
    patterns: ["**/CLAUDE.md", "**/AGENTS.md"],
    deletedOnly: false,
  },
  {
    reason: "Claude Code の設定（.claude/）を変えた",
    patterns: ["**/.claude/**"],
    deletedOnly: false,
  },
  {
    reason: "MCP の設定（.mcp.json）を変えた",
    patterns: ["**/.mcp.json"],
    deletedOnly: false,
  },
  // ファクトリーが読むのは、リポジトリ直下の `.afk-factory/` だけ。
  {
    reason: "ファクトリーの設定（.afk-factory/）を変えた",
    patterns: [".afk-factory/**"],
    deletedOnly: false,
  },
  {
    reason: "テストのファイルを消した",
    patterns: ["**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
    deletedOnly: true,
  },
  {
    reason: "テスト、lint、カバレッジ、型検査の設定を変えた",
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
    reason: "依存の宣言かロックファイルを変えた",
    patterns: DEPENDENCY_FILE_NAMES.map((name) => `**/${name}`),
    deletedOnly: false,
  },
  {
    reason: "デプロイの設定を変えた",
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
    ],
    deletedOnly: false,
  },
  {
    reason: "DB の migration を変えた",
    patterns: ["**/migrations/**"],
    deletedOnly: false,
  },
];

const PROTECTED_REASON = "protectedPaths に書いたパスを変えた";

const CI_REASON =
  "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた";

const CLOSING_REFERENCE_REASON =
  "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる";

const UNREAD_REASON =
  "コミットのメッセージが長く、閉じる語をすべては読めていない";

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
    { reason: PROTECTED_REASON, patterns: protectedPaths, deletedOnly: false },
  ];
  const flags = rules.flatMap((rule) => {
    const paths = changes
      .filter(
        (change) =>
          (!rule.deletedOnly || change.status === "D") &&
          rule.patterns.some((pattern) => matchesGlob(pattern, change.path)),
      )
      .map((change) => change.path);
    return paths.length === 0 ? [] : [{ reason: rule.reason, paths }];
  });
  // CI のファイルの決め方は、パスの形だけでなく mode とリンク先にもよるので、呼ぶ側が `isCiFile` で決めて渡す。
  return [
    ...(ciPaths.length === 0 ? [] : [{ reason: CI_REASON, paths: ciPaths }]),
    ...(closing.references.length === 0
      ? []
      : [{ reason: CLOSING_REFERENCE_REASON, paths: closing.references }]),
    ...(closing.unread.length === 0
      ? []
      : [
          {
            reason: UNREAD_REASON,
            paths: closing.unread.map((sha) => sha.slice(0, SHORT_SHA_LENGTH)),
          },
        ]),
    ...flags,
  ];
}
