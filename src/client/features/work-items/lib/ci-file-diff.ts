import type { CiFileEntry } from "@/client/features/work-items/api/work-items-api";

/** 足した行と消した行の合計がこれを超えたら、最初は畳む。 */
export const COLLAPSE_LINES = 400;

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
