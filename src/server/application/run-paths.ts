/**
 * 実行の作業のフォルダ(worktree)の絶対パスを返す。
 *
 * 作る側も、続きを探す側も、片付ける側も、同じパスを使う。場所の決まりを、ここに1つだけ持つ。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId 作業のフォルダを持つ実行の ID。
 * @returns 実行の作業のフォルダの絶対パス。
 */
export function workTreePath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/worktree`;
}

/**
 * 実行のエージェントの出力(`agent.jsonl`)の絶対パスを返す。
 *
 * 書く側(起動のたびに追記する)も、作業ログを読む側も、同じパスを使う。場所の決まりを、ここに1つだけ持つ。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId 出力を持つ実行の ID。
 * @returns エージェントの出力のファイルの絶対パス。ファイルがあるとは限らない。
 */
export function agentLogPath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/agent.jsonl`;
}

/**
 * ミューテーションテストのコマンドが書く、報告のファイルの絶対パスを返す。
 *
 * 作業のフォルダの外なので、報告が、検証したブランチの作業ツリーを汚さない。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId コマンドを流す実行の ID。
 * @returns 報告のファイルの絶対パス。ファイルがあるとは限らない。
 */
export function mutationReportPath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/mutation-report.json`;
}

/**
 * 録画の操作の台本の絶対パスを返す。
 *
 * 作業のフォルダの外なので、コミットにも、検証の「コミットしていない変更」にも入らない。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param ownerId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。続きの実行も、同じ台本を使う。
 * @returns 台本のファイルの絶対パス。ファイルがあるとは限らない。
 */
export function recordingScriptPath(
  dirs: { readonly runs: string },
  ownerId: string,
): string {
  return `${dirs.runs}/${ownerId}/recording-script.ts`;
}

/**
 * 実装したエージェントが、変更が関わる値を書き出す、表のファイルの絶対パスを返す。
 *
 * 作業のフォルダの外なので、コミットにも、検証の「コミットしていない変更」にも入らない。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param ownerId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。続きの実行も、同じ表を使う。
 * @returns 表のファイルの絶対パス。ファイルがあるとは限らない。
 */
export function valueTablePath(
  dirs: { readonly runs: string },
  ownerId: string,
): string {
  return `${dirs.runs}/${ownerId}/value-table.md`;
}

/**
 * 録画のコマンドが書き出す、録画のファイルの絶対パスを返す。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId コマンドを流す実行の ID。
 * @returns 録画のファイルの絶対パス。ファイルがあるとは限らない。
 */
export function recordingVideoPath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/recording.webm`;
}

/**
 * 設計に添えた画面の見本を、エージェントに読ませるために書くファイルの絶対パスを返す。
 *
 * 作業のフォルダの外なので、コミットにも、検証の「コミットしていない変更」にも入らない。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId 見本を読ませる実行の ID。設計を書いた実行とは限らない。
 * @returns 見本のファイルの絶対パス。ファイルがあるとは限らない。
 */
export function mockupFilePath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/mockup.html`;
}

/**
 * タスクの画像を、エージェントに読ませるために書き出すフォルダの絶対パスを返す。
 *
 * 作業のフォルダの外なので、コミットにも、検証の「コミットしていない変更」にも入らない。
 * 公開する文から除く関数(`withoutImageReferences`)が、このパスの形を読む。変えたら、そこも直す。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId 画像を読ませる実行の ID。続きの実行も、自分のフォルダに書き出す。
 * @returns フォルダの絶対パス。流れが動いている間だけある。
 */
export function runImagesPath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/images`;
}
