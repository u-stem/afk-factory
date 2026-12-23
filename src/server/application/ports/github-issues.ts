import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GhFailure } from "@/server/domain/gh-failure";
import type { ObservedIssueChanges } from "@/server/domain/issue-change";
import type {
  GithubIssue,
  UnreadableIssue,
} from "@/server/domain/issue-intake";

/**
 * 1つのリポジトリで、1つのラベルが付いた、開いている Issue の読み出し結果。
 *
 * `issues` は、新しく更新した順に並べる。ラベルを付けると更新日時が進むので、付けたばかりの Issue が先に来る。
 * `truncated` は、ページの数の上限に達して、読み切らずに止めたこと。
 */
export type LabeledIssues = {
  /** ログインしているユーザーの ID(GraphQL のノードの ID)。 */
  readonly viewerId: string;
  /** リポジトリの、GitHub が返した ID と正式な表記。 */
  readonly repository: {
    readonly id: string;
    readonly fullName: string;
  };
  /** リポジトリに、探した名前のラベルがあるか。大文字と小文字は、区別して探す。 */
  readonly labelExists: boolean;
  readonly issues: readonly (GithubIssue | UnreadableIssue)[];
  readonly truncated: boolean;
};

/** Issue の状態。開いているか、閉じているか。 */
export type IssueState = "open" | "closed";

/**
 * Issue の本文の編集とコメントの追加について、GitHub が今返している事実。
 *
 * 時刻と数だけを持つ。本文もコメントの文も、書いた人の名前も、含めない(この形に、文を入れる欄がない)。
 */
export type IssueChangeFacts = ObservedIssueChanges;

/**
 * ラベルを作った結果。
 *
 * - `created`: 作った
 * - `exists`: すでにあった。大文字と小文字だけが違う名前も、あるとみなす
 * - `refused`: GitHub が断った(権限がない、リポジトリが見つからない、受け付けない名前)
 * - 問い合わせられなかったときは、`gh` の失敗の種類
 */
export type LabelAnswer =
  | { readonly ok: true; readonly outcome: "created" | "exists" }
  | { readonly ok: false; readonly failure: GhFailure | "refused" };

/**
 * Issue を閉じた結果。
 *
 * - `rejected`: GitHub か gh が、確かに断った。何も変わっていない
 * - `rate_limited`: GitHub の回数の上限に当たった。何も変わっていない。間を空けて試し直す
 * - `unknown`: 閉じたか分からない。時間切れ、出力が大きすぎた、答えが読めない、GitHub の側の障害など
 *
 * 閉じる操作は、閉じている Issue に重ねても、何も変わらない。そのため、`unknown` も、呼ぶ側が試し直してよい。
 */
export type CloseAnswer =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly outcome: "rejected" | "rate_limited" | "unknown";
    };

/**
 * GitHub の Issue を読み、ラベルを作り、コメントを書き、Issue を閉じる。
 *
 * 認証は外の道具(`gh`)に任せる。どの操作も例外は投げず、できなければ失敗の種類か結果を返す。
 * 書くのは、ラベルを作る操作と、コメントを書く操作と、Issue を閉じる操作だけである。Issue の本文とラベルは、変えない。
 * 閉じるのは、人が「元の Issue も閉じる」を選んだときだけである(`docs/factory/pipeline.md` の「変更不要で完了」)。
 */
export interface GithubIssues {
  /**
   * リポジトリの、ラベルが付いた開いている Issue を読む。
   *
   * 検索の索引ではなく、リポジトリの Issue の一覧から読む。索引の遅れで、付けたばかりのラベルを見落とさないため。
   * 1つの問い合わせの答えが、確かめる文と、足す文の元になる。確かめた後に読み直さない。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param label ラベルの名前。
   * @returns 読めた Issue。リポジトリが読めない(見つからない、権限がない)ときは null。
   */
  readLabeledIssues(
    fullName: string,
    label: string,
  ): Promise<GithubAnswer<LabeledIssues | null>>;

  /**
   * リポジトリに、ラベルを作る。すでにあれば、何も変えない。
   *
   * 色と説明は、ファクトリーが決めた固定の値である。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param label 作るラベルの名前。
   */
  createLabel(fullName: string, label: string): Promise<LabelAnswer>;

  /**
   * Issue の状態(開いているか、閉じているか)を、ID で読む。
   *
   * 引けなかった Issue(消えた、権限がない)と、Issue でないものと、知らない状態は、答えに入れない。
   * 入れない Issue は、状態が分からないものとして、呼ぶ側が何も変えない。
   * 多くの ID は、一定の数ずつ分けて問い合わせる。1つでも問い合わせられなければ、全体を失敗にする。
   *
   * @param ids Issue の ID(GraphQL のノードの ID)。
   * @returns ID から状態への写し。
   */
  readIssueStates(
    ids: readonly string[],
  ): Promise<GithubAnswer<ReadonlyMap<string, IssueState>>>;

  /**
   * Issue の本文の編集とコメントの追加を、ID でまとめて読む。
   *
   * 返すのは、本文を最後に編集した時刻と、ファクトリー以外のコメントの作成時刻だけである。文と書いた人は、返さない。
   * 編集は、誰が編集したものでも含める。本文を直した編集だけで、タイトルだけの変更は含まない。
   * ログインしているユーザー自身の編集と、コメントも含める。
   * ファクトリーのコメントは、ログインしているユーザーが書き、本文がファクトリーの投稿の印で始まるものだけである(`isFactoryComment`)。
   * 本文は、ログインしているユーザーが書いたコメントのうち、Issue ごとの起点(`since`)より後のものだけを、ファクトリーのものか分けるときに読む。外には出さない。
   * 起点以下のコメントは、変化に数えないので、答えに入れない。ほかの人のコメントは、時刻だけを答えに入れる。
   * コメントは、新しい `ISSUE_COMMENT_READ_LIMIT` 件までを読む。
   * 引けなかった Issue(消えた、権限がない)と、Issue でないものは、答えに入れない。
   * 一部の欄だけを断られた Issue も、答えに入れない。断られた欄の null を、編集がないことと読み違えないため。
   * ログインしているユーザーのコメントの本文を断られた Issue も、数が決まらないので、答えに入れない。
   * 形が読めなかった Issue も、答えに入れない。その数は、`log` に固定の文で残す。
   * 多くの Issue は、一定の数ずつ分けて問い合わせる。1つでも問い合わせられなければ、全体を失敗にする。
   *
   * @param issues 読む Issue。`id` は、Issue の ID(GraphQL のノードの ID)。`since` は、見張りの起点で、これより後のコメントだけを分ける。
   * @returns ID から事実への写し。
   */
  readIssueChanges(
    issues: readonly { readonly id: string; readonly since: Date }[],
  ): Promise<GithubAnswer<ReadonlyMap<string, IssueChangeFacts>>>;

  /**
   * Issue に、コメントを1つ書く。
   *
   * 結果の読み替えは、PR にコメントを書く操作(`GithubReplies`)と同じである。
   * 結果が分からない(`unknown`)ときは、書かれたかもしれないので、呼ぶ側は試し直さない。
   * 本文は、呼ぶ側が決めた文をそのまま書く。この ports は、本文を直さない。
   *
   * @param input `issueId` は、Issue の ID(GraphQL のノードの ID)。`body` は、コメントの全文。
   */
  commentOnIssue(input: {
    readonly issueId: string;
    readonly body: string;
  }): Promise<WriteAnswer>;

  /**
   * Issue を閉じる。理由は「完了」(`COMPLETED`)である。
   *
   * 閉じている Issue に重ねても、何も変わらない。Issue のコメントも本文も、変えない。
   * 結果の読み替えは、コメントを書く操作と同じである。ただし、閉じたか分からない(`unknown`)ときは、試し直してよい。
   *
   * @param issueId Issue の ID(GraphQL のノードの ID)。形が違えば、GitHub を呼ばずに `rejected` を返す。
   */
  closeIssue(issueId: string): Promise<CloseAnswer>;
}
