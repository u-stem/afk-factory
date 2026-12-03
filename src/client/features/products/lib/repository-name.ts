/**
 * `owner/name` を、末尾に `/` の付いた所有者と、名前に分ける。画面で所有者を淡く、名前を強く出すため。
 *
 * @param fullName 正式な `owner/name`。
 * @returns `owner` は `acme/` のように `/` まで、`name` はその後ろ。`/` がなければ、全体を名前にする。
 */
export function splitFullName(fullName: string): {
  readonly owner: string;
  readonly name: string;
} {
  const slash = fullName.indexOf("/");
  if (slash < 0) return { owner: "", name: fullName };
  return {
    owner: fullName.slice(0, slash + 1),
    name: fullName.slice(slash + 1),
  };
}

/**
 * GitHub のリポジトリのページの URL を返す。
 *
 * @param fullName 正式な `owner/name`。サーバーが形を確かめた値なので、符号化しない。
 * @returns `https://github.com/owner/name`。
 */
export function githubUrl(fullName: string): string {
  return `https://github.com/${fullName}`;
}
