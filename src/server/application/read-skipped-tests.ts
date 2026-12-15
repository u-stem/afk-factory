import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import { isTestFile } from "@/server/domain/review-flags";
import { addsSkipMarker } from "@/server/domain/test-skip-markers";

/** 飛ばす書き方を探すときに読む、テストのファイル1つの大きさの上限(バイト)。超えたファイルは読まない。 */
export const SCANNED_TEST_FILE_MAX_BYTES = 1024 * 1024;

/** 飛ばす書き方を探すテストのファイルの数の上限。超えた分は、差分の順で後ろのファイルを読まない。 */
export const MAX_SCANNED_TEST_FILES = 200;

// 普通のファイルの mode。シンボリックリンクとサブモジュールは、中身を読まない。
const REGULAR_FILE_MODES: ReadonlySet<string> = new Set(["100644", "100755"]);

type Deps = {
  readonly git: Pick<GitWorkspace, "readBlob">;
  readonly logError: (message: string, error: unknown) => void;
};

/**
 * 変わったテストのファイルのうち、テストを飛ばす書き方の行を足したものを見つける。
 *
 * 足した行は、前の blob と後の blob の中身から決める(`addsSkipMarker`)。複製の blob を直接読むので、作業のフォルダと git の設定に左右されない。
 * 後の blob に飛ばす書き方がなければ、前の blob は読まない。
 * 読めなかったファイルは、ログに残して飛ばす。実行を失敗にも、一時停止にも、しない。印は知らせるだけで、読めなかったことで実行を止めないため。
 * 読めないのは、大きさが上限(`SCANNED_TEST_FILE_MAX_BYTES`)を超えたときと、git が答えなかったときである。バイナリは、テストの書き方がないので、ログに残さない。
 * 読むファイルは、数にも上限(`MAX_SCANNED_TEST_FILES`)を置く。超えたことは、ログに残す。
 *
 * @param deps 複製の blob を読む git と、ログに残す関数。
 * @param repository GitHub の `owner/name`。
 * @param diff 印を決めたのと同じ範囲の、木の差分。読めなかったときは undefined。
 * @returns 飛ばす書き方を足したテストのファイルのパス。差分の順。
 */
export async function readSkippedTestPaths(
  deps: Deps,
  repository: string,
  diff: readonly TreeDiffEntry[] | undefined,
): Promise<readonly string[]> {
  // 後の blob がない項目は、消したファイルで、足した行がない。
  const candidates = (diff ?? []).flatMap((entry) =>
    entry.newOid !== null &&
    isTestFile(entry.path) &&
    REGULAR_FILE_MODES.has(entry.newMode)
      ? [{ entry, newOid: entry.newOid }]
      : [],
  );
  if (candidates.length > MAX_SCANNED_TEST_FILES) {
    deps.logError(
      `Scanned only the first ${MAX_SCANNED_TEST_FILES} of ${candidates.length} test files in ${repository} for skip markers`,
      null,
    );
  }
  const skipped: string[] = [];
  for (const { entry, newOid } of candidates.slice(0, MAX_SCANNED_TEST_FILES)) {
    try {
      if (await addsMarker(deps, repository, entry, newOid)) {
        skipped.push(entry.path);
      }
    } catch (error) {
      deps.logError(
        `Failed to read the test file ${entry.path} in ${repository} for the skip marker scan:`,
        error,
      );
    }
  }
  return skipped;
}

// 1つのテストのファイルが、飛ばす書き方の行を足したか。大きすぎて読めなければ、ログに残して false にする。
async function addsMarker(
  deps: Deps,
  repository: string,
  entry: TreeDiffEntry,
  newOid: string,
): Promise<boolean> {
  const { git } = deps;
  const after = await git.readBlob(
    repository,
    newOid,
    SCANNED_TEST_FILE_MAX_BYTES,
  );
  if (after.kind === "too_large") return tooLarge(deps, repository, entry);
  if (after.kind === "binary") return false;
  // 後の中身に飛ばす書き方がなければ、前を読まずに済む。
  if (!addsSkipMarker(null, after.text)) return false;
  if (entry.oldOid === null || entry.status === "A") return true;
  const before = await git.readBlob(
    repository,
    entry.oldOid,
    SCANNED_TEST_FILE_MAX_BYTES,
  );
  if (before.kind === "too_large") return tooLarge(deps, repository, entry);
  return addsSkipMarker(
    before.kind === "text" ? before.text : null,
    after.text,
  );
}

function tooLarge(deps: Deps, repository: string, entry: TreeDiffEntry): false {
  deps.logError(
    `Skipped the test file ${entry.path} in ${repository}: it is over the size limit for the skip marker scan`,
    null,
  );
  return false;
}
