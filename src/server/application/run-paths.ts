import { workTreeOwnerId } from "@/server/domain/run";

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
 * 作業のフォルダが使う、作業ごとの複製の絶対パスを返す。
 *
 * 作業のフォルダの隣に置く。作業のフォルダと一緒に作り、一緒に消す(`GitWorkspace`)。
 *
 * @param worktree 作業のフォルダの絶対パス(`workTreePath`)。
 * @returns bare の複製のフォルダの絶対パス。フォルダがあるとは限らない。
 */
export function workClonePath(worktree: string): string {
  return `${worktree.slice(0, worktree.lastIndexOf("/"))}/clone.git`;
}

/**
 * 囲いの中のコマンドに使わせる、専用のホームの絶対パスを返す。
 *
 * 作業のフォルダの隣に置く。作業のフォルダがなくなると、片付けが消す(`RunFolders.removeUnusedHomes`)。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param ownerId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。続きの実行も、同じホームを使う。
 * @returns ホームのフォルダの絶対パス。フォルダがあるとは限らない。
 */
export function confinedHomePath(
  dirs: { readonly runs: string },
  ownerId: string,
): string {
  return `${dirs.runs}/${ownerId}/home`;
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
 * コマンドとエージェントが、作業のフォルダの外に書くときの、書く先のフォルダの絶対パスを返す。
 *
 * 実行の場所のほかの所は、囲いの中からも VM の中からも書かせない。ファクトリーが、Mac で読み書きするため。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param ownerId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。続きの実行も、同じフォルダに書く。
 */
export function outputsPath(
  dirs: { readonly runs: string },
  ownerId: string,
): string {
  return `${dirs.runs}/${ownerId}/out`;
}

/** コマンドが書くもの1つの、置き場。 */
export type RunOutput = {
  /** コマンドに書かせる場所。`outputsPath` の中である。 */
  readonly written: string;
  /** 終わった後に移して、残す場所。 */
  readonly kept: string;
};

/**
 * コマンドが書くものの、書かせる場所と、残す場所を決める。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param run コマンドを流す実行。
 * @param pathOf 残す場所を決める関数(`recordingVideoPath` など)。
 */
export function runOutputOf(
  dirs: { readonly runs: string },
  run: Parameters<typeof workTreeOwnerId>[0],
  pathOf: (dirs: { readonly runs: string }, runId: string) => string,
): RunOutput {
  const kept = pathOf(dirs, run.id);
  const name = kept.slice(kept.lastIndexOf("/"));
  return { written: `${outputsPath(dirs, workTreeOwnerId(run))}${name}`, kept };
}

/**
 * ミューテーションテストのコマンドが書く、報告のファイルを残す場所の絶対パスを返す。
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
 * 書くのはエージェントなので、書かせてよいフォルダ(`outputsPath`)に置く。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param ownerId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。続きの実行も、同じ台本を使う。
 * @returns 台本のファイルの絶対パス。ファイルがあるとは限らない。
 */
export function recordingScriptPath(
  dirs: { readonly runs: string },
  ownerId: string,
): string {
  return `${outputsPath(dirs, ownerId)}/recording-script.ts`;
}

/**
 * 録画のコマンドが書き出す、録画のファイルを残す場所の絶対パスを返す。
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
 * 撮影のコマンドが書いた画像を残す、フォルダの絶対パスを返す。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId コマンドを流す実行の ID。
 * @returns フォルダの絶対パス。フォルダがあるとは限らない。
 */
export function screenshotsPath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/screenshots`;
}

/**
 * 設計に添えた画面のモックアップを、エージェントに読ませるために書くファイルの絶対パスを返す。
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
