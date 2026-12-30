import { CONFIG_DIR, FORMER_CONFIG_DIR } from "@/server/domain/config-rules";
import { matchesGlob } from "@/server/domain/glob";
import { isTestFile } from "@/server/domain/review-flags";

/**
 * 変わったファイルの種類。
 *
 * - `production`: 本体のコード。動きを変えうるもので、設定、CI、エージェントへの指示も入る
 * - `test`: テストと、テストだけが使うもの
 * - `document`: 人が読む文書
 * - `generated`: 道具が書くファイル。ロックファイルと、書き出したもの
 */
export type CodeKind = "production" | "test" | "document" | "generated";

// `isTestFile` のほかの、テストだけが使うファイル。
const TEST_SUPPORT_PATTERNS: readonly string[] = [
  "**/*.test-support.*",
  "**/*_test.go",
  "**/*_test.py",
  "**/*_test.rb",
  "**/test_*.py",
  "**/e2e/**",
  "**/test/**",
  "**/tests/**",
];

const GENERATED_PATTERNS: readonly string[] = [
  "**/*.lock",
  "**/*.lockb",
  "**/package-lock.json",
  "**/npm-shrinkwrap.json",
  "**/pnpm-lock.yaml",
  "**/go.sum",
  "**/*.snap",
  "**/*.min.js",
  "**/*.min.css",
  "**/*.generated.*",
  "**/__generated__/**",
  "**/generated/**",
  "**/dist/**",
  // drizzle-kit が、マイグレーションごとに書き出す表の写しと一覧。隣の SQL は、人が中身を確かめるので、本体のコードのままにする。
  "**/meta/*_snapshot.json",
  "**/meta/_journal.json",
];

const DOCUMENT_PATTERNS: readonly string[] = [
  "**/*.md",
  // `.mdx` は、部品を読み込めるコードでもある。文書の置き場にあるものだけを、文書とみなす。
  "**/docs/**/*.mdx",
  "**/*.rst",
  "**/*.adoc",
];

// 文書の形でも、動きを変えうるもの。エージェントへの指示と、`src/` の中の、プログラムが読む文である。
const BEHAVIOUR_TEXT_PATTERNS: readonly string[] = [
  "**/CLAUDE.md",
  "**/AGENTS.md",
  "**/GEMINI.md",
  "**/SKILL.md",
  "**/.claude/**",
  "**/.agents/**",
  "**/.github/**",
  `**/${CONFIG_DIR}/**`,
  `**/${FORMER_CONFIG_DIR}/**`,
  "**/src/**",
];

/**
 * 変わったファイルの種類を、パスだけで決める。
 *
 * どれにも当たらないものは、本体のコードにする。見分けられない変更を、軽く扱わないためである。
 *
 * @param path リポジトリ直下からのパス。
 * @returns 種類。複数に当たるときは、テスト、道具が書くファイル、文書の順に、先に当たったもの。
 */
export function codeKindOf(path: string): CodeKind {
  const matches = (patterns: readonly string[]) =>
    patterns.some((pattern) => matchesGlob(pattern, path));
  if (isTestFile(path) || matches(TEST_SUPPORT_PATTERNS)) return "test";
  if (matches(GENERATED_PATTERNS)) return "generated";
  if (matches(DOCUMENT_PATTERNS) && !matches(BEHAVIOUR_TEXT_PATTERNS)) {
    return "document";
  }
  return "production";
}
