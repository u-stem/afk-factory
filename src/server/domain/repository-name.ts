// GitHub の owner は英数字とハイフン、名前は英数字と `.`、`_`、`-` だけを持つ。
// MCP の入口は、ツールの入力の `pattern` に同じ形を使う。`.` と `..` の部分は、`isFullName` が断る。
export const FULL_NAME_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

/**
 * GitHub の `owner/name` の形かを返す。
 *
 * 複製のパスと push の先の URL に使うので、外へ出るパスや、別のリポジトリを指す URL を作れないものに限る。
 * gh の答えを保存する前と、複製や push の直前の両方で確かめる。
 *
 * @param fullName 確かめる名前。
 */
export function isFullName(fullName: string): boolean {
  return (
    FULL_NAME_PATTERN.test(fullName) &&
    !fullName.split("/").some((part) => part === "." || part === "..")
  );
}
