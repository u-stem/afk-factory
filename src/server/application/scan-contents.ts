import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import { REGULAR_FILE_MODES } from "@/server/application/scan-test-files";
import type { TreeChange } from "@/server/domain/ci-files";
import {
  filesAddingHidden,
  isTextFile,
} from "@/server/domain/hidden-additions";
import { hiddenCharacterRuns } from "@/server/domain/hidden-characters";
import type { ContentScan } from "@/server/domain/review-flags";

type Deps = {
  readonly git: Pick<GitWorkspace, "textDiff">;
  readonly logError: (message: string, error: unknown) => void;
};

/**
 * 変更の中身が、差分を読む人とエージェントに見えるかを確かめる。
 *
 * 見えない文字を足したファイル(`hidden`)は、差分の足した行と、足したファイルの名前から決める。シンボリックリンクの行き先も、足した行である。
 * 確かめられないファイル(`unread`)は、文として差分に出るはずなのに、git がバイナリとして扱ったものである。
 * 差分を読めなかったときは、文として出るはずのファイルを、すべて確かめられないものにする。
 * 読めなかったことで、実行を失敗にも、一時停止にも、しない。印は知らせるだけのためである。
 *
 * @param deps 複製の差分を読む git と、ログに残す関数。
 * @param repository GitHub の `owner/name`。
 * @param range 印を決めるのと同じ範囲の、両端のコミット。
 * @param diff `changes` は、範囲で変わったファイル。`counted` は、同じ範囲の、行の数を添えた差分で、読めなかったときは undefined。
 * @returns 当たるファイルのパス。どちらも `changes` の順。
 */
export async function scanContents(
  deps: Deps,
  repository: string,
  range: { readonly from: string; readonly to: string },
  diff: {
    readonly changes: readonly TreeChange[];
    readonly counted: readonly TreeDiffEntry[] | undefined;
  },
): Promise<ContentScan> {
  const present = diff.changes.filter(({ status }) => status !== "D");
  const adding = await addingHidden(deps, repository, range);
  // 行の数は、バイナリのファイルでは null になる。中身が同じで、権限だけが変わったものも null なので、除く。
  // 差分がなければ、どれがバイナリか分からない。
  const uncounted =
    adding === undefined || diff.counted === undefined
      ? undefined
      : new Set(
          diff.counted
            .filter(
              ({ added, oldOid, newOid }) =>
                added === null && oldOid !== newOid,
            )
            .map(({ path }) => path),
        );
  return {
    hidden: present
      .filter(
        ({ status, path }) =>
          adding?.has(path) === true ||
          (status === "A" && hiddenCharacterRuns(path).length > 0),
      )
      .map(({ path }) => path),
    unread: present
      .filter(
        (change) =>
          REGULAR_FILE_MODES.has(change.newMode) &&
          isTextFile(change) &&
          uncounted?.has(change.path) !== false,
      )
      .map(({ path }) => path),
  };
}

// 差分の足した行に、見えない文字があるファイル。差分を読めなければ undefined。
async function addingHidden(
  { git, logError }: Deps,
  repository: string,
  { from, to }: { readonly from: string; readonly to: string },
): Promise<ReadonlySet<string> | undefined> {
  try {
    return new Set(filesAddingHidden(await git.textDiff(repository, from, to)));
  } catch (error) {
    logError(
      `Failed to read the diff of ${repository} for the scan of its contents:`,
      error,
    );
    return undefined;
  }
}
