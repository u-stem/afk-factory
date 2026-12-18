import type { ReleaseVersion } from "@/server/domain/release-tag";

/** 版を決めるために読む、1つのコミット。 */
export type Commit = {
  readonly subject: string;
  readonly body: string;
  /** 親が2つ以上のコミット。PR のマージの印で、書いた変更ではないので、分類しない。 */
  readonly isMerge: boolean;
};

/** 上げる桁。 */
export type Bump = "major" | "minor" | "patch";

// Conventional Commits の件名。`type:`、`type(scope):`、どちらも `!` を付けられる。
const SUBJECT = /^([a-z]+)(?:\([^)]*\))?(!)?:/i;

// 破壊的な変更の脚注。行の先頭だけを読む。
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE:/m;

function isBreaking(commit: Commit): boolean {
  return (
    SUBJECT.exec(commit.subject)?.[2] === "!" ||
    BREAKING_FOOTER.test(commit.body)
  );
}

function isFeature(commit: Commit): boolean {
  return SUBJECT.exec(commit.subject)?.[1]?.toLowerCase() === "feat";
}

/**
 * コミットの並びから、上げる桁を決める。
 *
 * - 破壊的な変更は、major を上げる。major が 0 の間は、minor を上げる(セマンティックバージョンの 0.x の慣習)
 * - `feat` は、minor を上げる
 * - それ以外は、patch を上げる。新しいコミットがあるのに、分類するものが空でも、patch である
 *
 * 1回のリリースで上げるのは1桁だけで、当てはまるうち、いちばん大きいものにする。
 *
 * @param commits 前のタグより後のコミット。マージのコミットは、分類しない。
 * @param major 前の版の major。
 */
export function bumpOf(commits: readonly Commit[], major: number): Bump {
  const written = commits.filter((commit) => !commit.isMerge);
  if (written.some(isBreaking)) return major === 0 ? "minor" : "major";
  if (written.some(isFeature)) return "minor";
  return "patch";
}

/**
 * 前の版に、コミットから決めた桁の上げを当てる。
 *
 * @param previous 前の版。
 * @param commits 前のタグより後のコミット。
 */
export function nextVersion(
  previous: ReleaseVersion,
  commits: readonly Commit[],
): ReleaseVersion {
  switch (bumpOf(commits, previous.major)) {
    case "major":
      return { major: previous.major + 1, minor: 0, patch: 0 };
    case "minor":
      return { major: previous.major, minor: previous.minor + 1, patch: 0 };
    case "patch":
      return { ...previous, patch: previous.patch + 1 };
  }
}
