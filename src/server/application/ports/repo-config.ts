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

/**
 * 設定のファイルの、形が合わない場所。
 *
 * リポジトリが書いた文は、画面とログへ出さないので、場所と誤りの種類だけを持つ。
 */
export type RepoConfigIssue =
  /** JSON として読めない。 */
  | { readonly kind: "json" }
  /** 形が合わない。`path` は zod の場所を `.` でつないだもの(例: `checks.0.run`)。ファイル全体なら空文字。 */
  | {
      readonly kind: "shape";
      readonly path: string;
      readonly problem: RepoConfigProblem;
    };

/** 形が合わない誤りの、大まかな種類。 */
export type RepoConfigProblem =
  /** その場所に値がない。 */
  | "missing"
  /** その場所の配列か文字列が空である。 */
  | "empty"
  /** 値はあるが、型か中身が合わない。 */
  | "invalid";

/** 既定のブランチの先頭で、設定のファイルを読んだ結果。 */
export type RepoConfigRead =
  | { readonly kind: "missing" }
  | { readonly kind: "invalid"; readonly issues: readonly RepoConfigIssue[] }
  | { readonly kind: "present"; readonly config: RepoConfig };
