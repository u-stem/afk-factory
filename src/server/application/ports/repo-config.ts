import type {
  CheckKind,
  RepoRequirement,
  WorkflowChanges,
} from "@/server/domain/config-rules";
import type { ScheduledCheckRegistration } from "@/server/domain/scheduled-check";

/** リポジトリの `.afktory/config.json` の中身。ファクトリーは、準備で決めたコミット(PR を作る実行は着手のコミット、修正の実行は PR の基点)の時点から読む。 */
export type RepoConfig = {
  /** 実行の場所に要る仕組み。`docker` があれば、実行を VM の中で動かす。決めていなければ、欄がない。 */
  readonly requires?: readonly RepoRequirement[] | undefined;
  /** 検証やテストがつなぐサービス(データベースなど)を起こすコマンド。準備の前、検証のたび、再開のときに、順に流す。`requires` に `docker` があるときだけ書ける。決めていなければ、欄がない。 */
  readonly services?: readonly string[] | undefined;
  /** 着手の前に、worktree の中で順に流すコマンド。 */
  readonly setup: readonly string[];
  /** 検証のコマンド。流す順に並ぶ。1つ以上ある。`kind` は、ファクトリーの特別な扱いを決める印で、省くと特別な扱いはない。 */
  readonly checks: readonly {
    readonly name: string;
    readonly run: string;
    readonly kind?: CheckKind | undefined;
  }[];
  /** PR 前のレビューの直前に、作業のフォルダの中で1回流す、ミューテーションテストのコマンド。決めていなければ、欄がない。 */
  readonly mutation?: { readonly run: string } | undefined;
  /** PR を作る直前(`comment` が入なら、修正の実行の push の直前にも)に、作業のフォルダの中で1回流す、操作の録画を作るコマンド。決めていなければ、欄がない。 */
  readonly recording?:
    | {
        readonly run: string;
        /** 同じコマンドを、録画の後に、変えた画面の画像を撮るためにも流すか。省くと、流さない。 */
        readonly screenshots?: boolean | undefined;
        /** 残した録画と画像を、PR のコメントに貼るか。入なら、修正の実行でも録って撮る。省くと、貼らない。 */
        readonly comment?: boolean | undefined;
      }
    | undefined;
  /** PR の本文に足す欄を書いたファイルの、リポジトリ直下からのパス。決めていなければ null。 */
  readonly prTemplate: string | null;
  /** 変えたら注意が必要な変更の印を付けるパス(glob)。 */
  readonly protectedPaths: readonly string[];
  /** CI のファイルの変更を、push の前に止めるか。省くと `hold`。 */
  readonly workflowChanges: WorkflowChanges;
  /** 点検の登録。流し方は人が画面で決めるので、ここには持たない。決めていなければ、欄がない(空の並びと同じに扱う)。 */
  readonly scheduledChecks?: readonly ScheduledCheckRegistration[] | undefined;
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

/**
 * 形が合わない誤りの、大まかな種類の一覧。
 *
 * - `missing`: その場所に値がない
 * - `empty`: その場所の配列か文字列が空である
 * - `invalid`: 値はあるが、型か中身が合わない
 */
export const REPO_CONFIG_PROBLEMS = ["missing", "empty", "invalid"] as const;

/** 形が合わない誤りの、大まかな種類。 */
export type RepoConfigProblem = (typeof REPO_CONFIG_PROBLEMS)[number];

/**
 * 設定のファイルの、形が合わない場所の並び。
 *
 * 持つ件数には上限がある。超えた分は、件数だけを持つ。画面が、まだ直す場所が残っていることを出すため。
 */
export type RepoConfigIssues = {
  /** 見つかった順の、上限までの場所。 */
  readonly items: readonly RepoConfigIssue[];
  /** 上限を超えて、`items` に入れなかった件数。なければ 0。 */
  readonly omitted: number;
};

/** 既定のブランチの先頭で、設定のファイルを読んだ結果。 */
export type RepoConfigRead =
  | { readonly kind: "missing" }
  | { readonly kind: "invalid"; readonly issues: RepoConfigIssues }
  | { readonly kind: "present"; readonly config: RepoConfig };
