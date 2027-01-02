import type {
  CiFileContentAnswer,
  CiFileEntry,
} from "@/client/features/work-items/api/work-items-api";

/** 足した行と消した行の合計がこれを超えたら、最初は畳む。 */
export const COLLAPSE_LINES = 400;

/** 画面を開く前に中身を読むファイルの数の上限。 */
export const PRELOAD_FILES = 10;

/**
 * ファイルの枠に差分を出すか。
 *
 * シンボリックリンク、サブモジュール、バイナリ、mode だけの変化は、差分を出さず、見出しの下の一文(`fileNote`)で示す。
 * 行の数が分からない(大きくて数えなかった)ファイルは、差分を出す側にする。中身を読んでバイナリと分かれば、そのときに示す。
 *
 * @param file 一覧の1つのファイル。
 */
export function showsDiff(file: CiFileEntry): boolean {
  if (file.kind !== "file" || file.binary === true) return false;
  return (
    file.added === null ||
    file.deleted === null ||
    file.added + file.deleted > 0
  );
}

/**
 * 変更の後のファイルに、見えない文字が残るか。残るファイルには、注意の文を添える。
 *
 * @param file 一覧の1つのファイル。パスとリンク先に残るかを答える。
 * @param content 中身を読んだ答え。まだ読んでいなければ undefined。
 */
export function leavesHiddenCharacters(
  file: Pick<CiFileEntry, "hasHiddenCharacters">,
  content: CiFileContentAnswer | undefined,
): boolean {
  return (
    file.hasHiddenCharacters ||
    (content?.kind === "text" && content.hasHiddenCharacters)
  );
}

/**
 * 差分を、最初は畳んでおくか。畳んだファイルは、「差分を表示」を押したときに中身を読む。
 *
 * 足した行と消した行の合計が `COLLAPSE_LINES` を超えるか、ファイルが大きい(`large`)か、行の数が分からないときに畳む。
 *
 * @param file 一覧の1つのファイル。
 */
export function startsCollapsed(file: CiFileEntry): boolean {
  if (file.large || file.added === null || file.deleted === null) return true;
  return file.added + file.deleted > COLLAPSE_LINES;
}

/**
 * 画面を開く前に中身を読むファイルを選ぶ。
 *
 * 差分を出し(`showsDiff`)、最初に畳まない(`startsCollapsed` でない)ファイルのうち、先頭から `PRELOAD_FILES` 個までを選ぶ。
 * 選ばなかったファイルには「差分を表示」を置き、押したときに読む。
 * 数を絞るのは、ファイルが多いときに、すべてを読み終えるまで画面が出ないことを避けるため。
 * 一覧の並びだけで決めるので、読み直しても選ぶファイルは変わらない。開いた後に、下の差分が現れて動くことはない。
 *
 * @param files 一覧のファイル。一覧の並びのまま渡す。
 * @returns 前もって中身を読むファイル。一覧の並びのまま。
 */
export function preloadedFiles(
  files: readonly CiFileEntry[],
): readonly CiFileEntry[] {
  return files
    .filter((file) => showsDiff(file) && !startsCollapsed(file))
    .slice(0, PRELOAD_FILES);
}
