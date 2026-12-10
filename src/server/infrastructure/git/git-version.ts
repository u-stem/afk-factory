/** git の版。 */
export type GitVersion = {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
};

/**
 * `git merge-tree --write-tree` が使える、いちばん古い git の版。
 *
 * 衝突の解消が使う。版を `mise.toml` では固定しない。ファクトリーが動かす git は、サーバーの PATH にあるものである。
 */
export const MERGE_TREE_WRITE_TREE_VERSION = { major: 2, minor: 38 } as const;

// `git version 2.56.1` のほか、`2.39.5 (Apple Git-154)` や `2.45.1.windows.1` のような後ろの印と、パッチのない `2.46` を受ける。
const VERSION = /^git version (\d+)\.(\d+)(?:\.(\d+))?/;

/**
 * `git version` の出力から、版を読む。
 *
 * @param stdout `git version` の標準出力。
 * @returns 版。パッチの番号がなければ 0。読めなければ例外を投げる。
 */
export function parseGitVersion(stdout: string): GitVersion {
  const match = VERSION.exec(stdout);
  if (match === null) {
    throw new Error(`could not read the version of git: ${stdout.trim()}`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3] ?? 0),
  };
}

/**
 * 版が、求める版以上かを答える。
 *
 * @param version 確かめる版。
 * @param wanted 求める版。パッチは比べない。
 */
export function isAtLeast(
  version: GitVersion,
  wanted: { readonly major: number; readonly minor: number },
): boolean {
  if (version.major !== wanted.major) return version.major > wanted.major;
  return version.minor >= wanted.minor;
}
