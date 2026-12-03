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
