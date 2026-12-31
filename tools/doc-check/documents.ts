import { join } from "node:path";

/**
 * 文書の検査が読む、文書の一覧。
 *
 * 文書を読む検査は、どれもこの一覧を使う。検査ごとに対象が食い違うのを防ぐため。
 */

const REPO_ROOT = join(import.meta.dir, "..", "..");

// 作業用の文書は、コミットしないので読まない。
const WORKING_DOCS = "docs/superpowers/";

// リポジトリの直下の文書と、その文体。
const ROOT_DOCUMENTS: Readonly<Record<string, "dearu" | "desumasu">> = {
  "CLAUDE.md": "dearu",
  "CONTRIBUTING.md": "desumasu",
  "README.md": "desumasu",
  "SECURITY.md": "desumasu",
};

// です・ます調で書くフォルダ。templates/ は、利用者が写して読む README があるため。
const DESUMASU_FOLDERS = ["docs/guide/", "docs/reference/", "templates/"];

/** 検査する文書の、リポジトリの直下からのパス。名前の順。 */
export const DOCUMENTS: readonly string[] = [
  ...Object.keys(ROOT_DOCUMENTS),
  ...new Bun.Glob("{docs,templates}/**/*.md").scanSync({ cwd: REPO_ROOT }),
]
  .filter((file) => !file.startsWith(WORKING_DOCS))
  .sort();

/**
 * です・ます調で書く文書かを返す。ほかは、だ・である調で書く。
 *
 * 割り当ての決まりは CLAUDE.md の「文書」にある。
 *
 * @param file リポジトリの直下からのパス。
 */
export function isDesumasu(file: string): boolean {
  return (
    ROOT_DOCUMENTS[file] === "desumasu" ||
    DESUMASU_FOLDERS.some((folder) => file.startsWith(folder))
  );
}
