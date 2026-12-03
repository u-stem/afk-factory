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

/**
 * 登録したリポジトリの、読み上げに使う名前を決める。
 *
 * ふだんは、読み直した一覧から、GitHub が返した正式な表記を引く。
 * 読み直しに失敗したか、その間に別のタブで外されて一覧にないときは、入力した値を使う。登録できたことは知らせるため。
 *
 * @param id 登録の API が返したリポジトリの ID。
 * @param submitted 送った文。名前だけ、`owner/name` か URL の入力か、押した候補の正式な表記。
 * @param repositories 今の一覧。
 * @returns 正式な `owner/name` か、前後の空白を除いた入力。
 */
export function addedRepositoryName(
  id: string,
  submitted: string,
  repositories: readonly { readonly id: string; readonly fullName: string }[],
): string {
  return (
    repositories.find((repository) => repository.id === id)?.fullName ??
    submitted.trim()
  );
}
