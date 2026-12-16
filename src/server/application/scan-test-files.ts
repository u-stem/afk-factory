import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { TreeChange } from "@/server/domain/ci-files";
import { isTestFile, type TestScan } from "@/server/domain/review-flags";
import {
  addsSkipMarker,
  canHoldSkipMarker,
} from "@/server/domain/test-skip-markers";

/** 飛ばす書き方を探すときに読む、テストのファイル1つの大きさの上限(バイト)。超えたファイルは読まず、確かめていないものとして知らせる。 */
export const SCANNED_TEST_FILE_MAX_BYTES = 1024 * 1024;

/** 飛ばす書き方を探すテストのファイルの数の上限。足したか変えたファイルと、消したファイルに、それぞれ当てる。超えた分の足したか変えたファイルは、確かめていないものとして知らせる。 */
export const MAX_SCANNED_TEST_FILES = 200;

/** 普通のファイルの mode。シンボリックリンクとサブモジュールは、中身を読まない。 */
export const REGULAR_FILE_MODES: ReadonlySet<string> = new Set([
  "100644",
  "100755",
]);

type Deps = {
  readonly git: Pick<GitWorkspace, "readBlob">;
  readonly logError: (message: string, error: unknown) => void;
};

// 1つのファイルを確かめた結果。
type Verdict = "skipped" | "clean" | "unread";

// 後の blob を読める、足したか変えたテストのファイル。
type Candidate = { readonly entry: TreeDiffEntry; readonly newOid: string };

// 中身を読む対象のテストのファイルか。飛ばす書き方を探す言語(`canHoldSkipMarker`)のファイルだけを読む。
function isScanned(path: string): boolean {
  return isTestFile(path) && canHoldSkipMarker(path);
}

/**
 * 変わったテストのファイルの中身を読んで、テストを飛ばす書き方の行を足したか確かめる。
 *
 * 足した行は、前の blob と後の blob の中身から決める(`addsSkipMarker`)。複製の blob を直接読むので、作業のフォルダと git の設定に左右されない。
 * 読むのは、JavaScript と TypeScript のテストのファイルだけである(`canHoldSkipMarker`)。
 * 後の blob に飛ばす書き方がなければ、前の blob は読まない。
 *
 * 名前の変更を追わないので、動かしたファイルは、消したファイルと足したファイルになる。
 * 足したファイルの飛ばす書き方は、同じ差分で消したテストのファイルの行と比べる。動かしただけなら、足した行にならない。
 * 消したファイルは、足したファイルに飛ばす書き方があるときにだけ、1回読む。
 * 消したファイルが読めないときは、比べる行が減るだけで、確かめられなかったことにはしない。
 *
 * 確かめられなかったファイル(`unread`)は、大きさが上限(`SCANNED_TEST_FILE_MAX_BYTES`)を超えたものと、git が読めなかったものと、数の上限(`MAX_SCANNED_TEST_FILES`)を超えたものである。
 * 読めなかったことで、実行を失敗にも、一時停止にも、しない。印は知らせるだけで、確かめられなかったことも、印で知らせるため。
 * 上限を超えたことは、誤りではないので、ログに残さない。git が読めなかったことだけを、本物の誤りとして、ログに残す。
 * バイナリは、テストの書き方がないので、確かめられなかったことにしない。
 *
 * @param deps 複製の blob を読む git と、ログに残す関数。
 * @param repository GitHub の `owner/name`。
 * @param diff 印を決めたのと同じ範囲の、木の差分。読めなかったときは undefined。
 * @returns 飛ばす書き方を足したファイルと、確かめられなかったファイルのパス。差分の順。
 */
export async function scanTestFiles(
  deps: Deps,
  repository: string,
  diff: readonly TreeDiffEntry[] | undefined,
): Promise<TestScan> {
  const entries = diff ?? [];
  // 後の blob がない項目は、消したファイルで、足した行がない。
  const candidates: Candidate[] = entries.flatMap((entry) =>
    entry.newOid !== null &&
    isScanned(entry.path) &&
    REGULAR_FILE_MODES.has(entry.newMode)
      ? [{ entry, newOid: entry.newOid }]
      : [],
  );
  const removed = removedLines(deps, repository, entries);
  const skipped: string[] = [];
  const unread: string[] = [];
  for (const candidate of candidates.slice(0, MAX_SCANNED_TEST_FILES)) {
    const verdict = await verdictOf(deps, repository, candidate, removed);
    if (verdict === "skipped") skipped.push(candidate.entry.path);
    if (verdict === "unread") unread.push(candidate.entry.path);
  }
  unread.push(
    ...candidates.slice(MAX_SCANNED_TEST_FILES).map(({ entry }) => entry.path),
  );
  return { skipped, unread };
}

// 同じ差分で消したテストのファイルの中身を、1つの文にして返す関数。最初に呼ばれたときに、1回だけ読む。
function removedLines(
  deps: Deps,
  repository: string,
  entries: readonly TreeDiffEntry[],
): () => Promise<string> {
  let cached: Promise<string> | undefined;
  return () => {
    cached ??= readRemoved(deps, repository, entries);
    return cached;
  };
}

async function readRemoved(
  deps: Deps,
  repository: string,
  entries: readonly TreeDiffEntry[],
): Promise<string> {
  const oids = entries
    .flatMap((entry) =>
      entry.status === "D" &&
      entry.oldOid !== null &&
      isScanned(entry.path) &&
      REGULAR_FILE_MODES.has(entry.oldMode)
        ? [{ path: entry.path, oid: entry.oldOid }]
        : [],
    )
    .slice(0, MAX_SCANNED_TEST_FILES);
  const texts: string[] = [];
  for (const { path, oid } of oids) {
    try {
      const read = await deps.git.readBlob(
        repository,
        oid,
        SCANNED_TEST_FILE_MAX_BYTES,
      );
      if (read.kind === "text") texts.push(read.text);
    } catch (error) {
      deps.logError(
        `Failed to read the deleted test file ${path} in ${repository} for the skip marker scan:`,
        error,
      );
    }
  }
  return texts.join("\n");
}

// 1つのテストのファイルを確かめる。git が読めなければ、本物の誤りとして、ログに残す。
async function verdictOf(
  deps: Deps,
  repository: string,
  candidate: Candidate,
  removed: () => Promise<string>,
): Promise<Verdict> {
  try {
    return await check(deps, repository, candidate, removed);
  } catch (error) {
    deps.logError(
      `Failed to read the test file ${candidate.entry.path} in ${repository} for the skip marker scan:`,
      error,
    );
    return "unread";
  }
}

async function check(
  deps: Deps,
  repository: string,
  { entry, newOid }: Candidate,
  removed: () => Promise<string>,
): Promise<Verdict> {
  const { git } = deps;
  const after = await git.readBlob(
    repository,
    newOid,
    SCANNED_TEST_FILE_MAX_BYTES,
  );
  if (after.kind === "too_large") return "unread";
  if (after.kind === "binary") return "clean";
  // 後の中身に飛ばす書き方がなければ、前を読まずに済む。
  if (!addsSkipMarker(null, after.text)) return "clean";
  // 足したファイルの比べる先は、同じ差分で消したテストのファイルの行。変えたファイルは、自分の前の blob。
  if (entry.status === "A" || entry.oldOid === null) {
    return addsSkipMarker(await removed(), after.text) ? "skipped" : "clean";
  }
  const before = await git.readBlob(
    repository,
    entry.oldOid,
    SCANNED_TEST_FILE_MAX_BYTES,
  );
  if (before.kind === "too_large") return "unread";
  return addsSkipMarker(before.kind === "text" ? before.text : null, after.text)
    ? "skipped"
    : "clean";
}

/**
 * 差分を読めなかったときの、テストのファイルの確かめ。足したか変えた、読む対象のテストのファイルを、すべて確かめられなかったものにする。
 *
 * 変わったファイルの一覧は、差分とは別に読むので、差分だけが読めないことがある。
 * 既存のテストを変えた印は、消した行を数えられなければ、印を付ける側に倒す。飛ばす書き方も、確かめていないことを、印で知らせる。
 *
 * @param changes 変わったファイルの一覧。
 * @returns `unread` だけを持つ結果。
 */
export function unreadWithoutDiff(changes: readonly TreeChange[]): TestScan {
  return {
    skipped: [],
    unread: changes
      .filter(
        (change) =>
          change.status !== "D" &&
          isScanned(change.path) &&
          REGULAR_FILE_MODES.has(change.newMode),
      )
      .map((change) => change.path),
  };
}
