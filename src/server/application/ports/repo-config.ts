/** リポジトリの `.afk-factory/config.json` の中身。ファクトリーは着手のコミットの時点から読む。 */
export type RepoConfig = {
  /** 着手の前に、worktree の中で順に流すコマンド。 */
  readonly setup: readonly string[];
  /** 検証のコマンド。流す順に並ぶ。1つ以上ある。 */
  readonly checks: readonly { readonly name: string; readonly run: string }[];
  /** PR のテンプレートの、リポジトリ直下からのパス。決めていなければ null。 */
  readonly prTemplate: string | null;
  /** 変えたら人の確認が要る印を付けるパス(glob)。 */
  readonly protectedPaths: readonly string[];
};
