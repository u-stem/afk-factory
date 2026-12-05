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

/**
 * 見つかったものから、実行の失敗の詳細を作る。
 *
 * @param findings 見つかったもの。1件以上。
 * @param shortShaLength 詳細に出す、コミットの SHA の長さ。
 * @returns 1件ずつ、ルール、場所、コミットと、誤検出として通すときの行を書いた文。
 */
export function leakFoundDetail(
  findings: readonly LeakFinding[],
  shortShaLength: number,
): string {
  return [
    "secrets were found in the commits to push; nothing was pushed",
    ...findings.map((finding) =>
      [
        `- ${finding.rule} in ${finding.file}:${finding.line} (commit ${finding.commit.slice(0, shortShaLength)})`,
        `  to allow a false positive, add this line to .gitleaksignore on the default branch: ${ignoreLine(finding)}`,
      ].join("\n"),
    ),
  ].join("\n");
}
