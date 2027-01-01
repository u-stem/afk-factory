/**
 * 動いているサーバーと CLI が使わないフォルダ。
 *
 * ここにない場所は、使うものとみなす。足し忘れても、要らないリリースが1つ増えるだけで、変更が届かないことはないため。
 * 足す前に、`src/`、`bin/`、`setup` が読まないことを確かめる。`docs/` のほかのフォルダは、アシスタントと「ドキュメント」が読む。
 */
export const UNUSED_FOLDERS = [
  ".afktory/",
  ".github/",
  "docs/development/",
  "docs/ui/",
  "e2e/",
  "tools/",
] as const;

// 上のフォルダの中で、使うもの。サーバーが画面を作るときに、`bunfig.toml` の `plugins` から読む。
const USED_FOLDERS = ["tools/build/"] as const;

/** 動いているサーバーと CLI が使わないファイル。GitHub で読む文書と、開発の道具の設定である。 */
export const UNUSED_FILES = [
  ".commitlintrc.json",
  ".dependency-cruiser.cjs",
  ".oxlintrc.json",
  ".textlintrc.desumasu.json",
  ".textlintrc.json",
  "ACCESSIBILITY.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "README.md",
  "SECURITY.md",
  "docs/README.md",
  "docs/glossary.md",
  "knip.json",
  "knip.production.json",
  "lefthook.yml",
  "playwright.config.ts",
  "prh-notation.yml",
  "prh.yml",
] as const;

// テストと、テストだけが使う補助。本番のコードから import できないことは、`.dependency-cruiser.cjs` が確かめる。
const TEST = /\.(?:test|test-support)\.[cm]?tsx?$/;

/**
 * 動いているサーバーか CLI が使うファイルかを返す。変わっていれば、リリースを作る。
 *
 * @param path リポジトリの直下からのパス。
 */
export function isShipped(path: string): boolean {
  if (TEST.test(path)) return false;
  if (USED_FOLDERS.some((folder) => path.startsWith(folder))) return true;
  return !(
    UNUSED_FILES.some((file) => file === path) ||
    UNUSED_FOLDERS.some((folder) => path.startsWith(folder))
  );
}
