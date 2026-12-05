/**
 * push の前の走査で見つかった、秘密の値らしいもの1件。
 *
 * 値そのものは持たない。実行の記録と画面に、値を渡さないため。
 */
export type LeakFinding = {
  /** 当たったルールの ID。 */
  readonly rule: string;
  /** リポジトリ直下からのパス。 */
  readonly file: string;
  /** 値が始まる行。1 から数える。 */
  readonly line: number;
  /** 値を含むコミットの SHA。 */
  readonly commit: string;
};

// 誤検出を通すときに、既定のブランチの `.gitleaksignore` に書く行。
// コミットの SHA を含めない。やり直すとコミットの SHA が変わり、含めた行は効かなくなるため。
function ignoreLine(finding: LeakFinding): string {
  return `${finding.file}:${finding.rule}:${finding.line}`;
}

// 詳細に出す、通すときの行の組の上限。
// フィクスチャのファイルには、偽の鍵が何百も入りうる。詳細は実行の記録に保存され、画面にも出るため、長さを抑える。
const MAX_GROUPS = 20;

type Group = {
  readonly finding: LeakFinding;
  readonly commits: Set<string>;
};

/**
 * 見つかったものから、実行の失敗の詳細を作る。
 *
 * 通すときの行が同じものは、1つにまとめる。出すのは、最初に見つけた順の先頭 20 組までで、残りは件数だけを書く。
 *
 * @param findings 見つかったもの。1件以上。
 * @param shortShaLength 詳細に出す、コミットの SHA の長さ。
 * @returns 通すときの行の組ごとに、ルール、場所、コミットと、その行を書いた文。
 */
export function leakFoundDetail(
  findings: readonly LeakFinding[],
  shortShaLength: number,
): string {
  const groups = new Map<string, Group>();
  for (const finding of findings) {
    const key = ignoreLine(finding);
    const group = groups.get(key) ?? { finding, commits: new Set<string>() };
    group.commits.add(finding.commit.slice(0, shortShaLength));
    groups.set(key, group);
  }
  const all = [...groups.values()];
  const rest = all.length - MAX_GROUPS;
  return [
    "secrets were found in the commits to push; nothing was pushed",
    ...all
      .slice(0, MAX_GROUPS)
      .map(({ finding, commits }) =>
        [
          `- ${finding.rule} in ${finding.file}:${finding.line} (${commits.size === 1 ? "commit" : "commits"} ${[...commits].join(", ")})`,
          `  to allow a false positive, add this line to .gitleaksignore on the default branch: ${ignoreLine(finding)}`,
        ].join("\n"),
      ),
    ...(rest > 0 ? [`- and ${rest} more`] : []),
  ].join("\n");
}
