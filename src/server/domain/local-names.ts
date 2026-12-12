/** この Mac の、GitHub に書く文に出さない場所の名前。 */
export type LocalNames = {
  /**
   * ホームのフォルダ、ファクトリーのデータのフォルダなどの、絶対パスと、書き換える先の名前。
   * 空のパスは、何にも当たらない。
   */
  readonly folders: readonly {
    readonly path: string;
    readonly placeholder: string;
  }[];
  /** OS のユーザー名。 */
  readonly userName: string;
};

/** ホームのフォルダを書き換える先。シェルの `~` と同じである。 */
export const HOME_PLACEHOLDER = "~";

/** ファクトリーのデータのフォルダを書き換える先。ホームの下にあるので、ホームより先に書き換える。 */
export const DATA_PLACEHOLDER = "AFK_FACTORY_DATA";

/** ファクトリー自身のソースのフォルダを書き換える先。 */
export const SOURCE_PLACEHOLDER = "AFK_FACTORY_SOURCE";

// 正規表現の中で、文字どおりに使う。
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 末尾のスラッシュを除いたパス。空のパスは空のまま。
function trimmed(path: string): string {
  return path.replace(/[/\\]+$/, "");
}

/**
 * 文の中の、この Mac のフォルダのパスを、短い名前に書き換える。
 *
 * パスは大文字と小文字を区別せずに探す。長いパスから先に書き換える。データのフォルダがホームの下にあっても、データのフォルダの名前になる。
 * 書き換えるのは、パスの後に、英数字、`_`、`-`、`.` と英数字が続かないときだけである。文末の `.` は、パスの続きではない。
 * `/Users/alice2` は、別の名前なので、書き換えない。残った名前は、`revealsLocalName` が見つけて、止める。
 * 書き換えた先の名前は、同じ文の中で、もう一度は書き換えない。
 *
 * @param text 書き換える文。
 * @param names この Mac の名前。
 */
export function replaceLocalFolders(text: string, names: LocalNames): string {
  const folders = names.folders
    .map((folder) => ({ ...folder, path: trimmed(folder.path) }))
    .filter((folder) => folder.path !== "")
    .toSorted((a, b) => b.path.length - a.path.length);
  if (folders.length === 0) return text;
  const pattern = new RegExp(
    `(?:${folders.map((folder) => escapeRegExp(folder.path)).join("|")})` +
      "(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])",
    "gi",
  );
  return text.replaceAll(pattern, (match) => {
    const lower = match.toLowerCase();
    return (
      folders.find((folder) => folder.path.toLowerCase() === lower)
        ?.placeholder ?? match
    );
  });
}

/**
 * 文に、この Mac のホームのフォルダ、データのフォルダ、OS のユーザー名のパスの一部があるかを答える。
 *
 * パスは大文字と小文字を区別せずに探す。ユーザー名は、パスの部分(`/` か `\` に挟まれた語)としてだけ探す。
 * ほかの語の中の同じ綴りは、当てない。
 * 空のパスと空のユーザー名は、何にも当たらない。
 *
 * @param text 確かめる文。
 * @param names この Mac の名前。
 */
export function revealsLocalName(text: string, names: LocalNames): boolean {
  const lower = text.toLowerCase();
  if (
    names.folders.some(
      (folder) =>
        trimmed(folder.path) !== "" &&
        lower.includes(trimmed(folder.path).toLowerCase()),
    )
  ) {
    return true;
  }
  return (
    names.userName !== "" &&
    new RegExp(
      `(?:^|[/\\\\])${escapeRegExp(names.userName)}(?:[/\\\\]|$)`,
      "i",
    ).test(text)
  );
}
