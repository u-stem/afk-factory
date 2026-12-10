import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GhFailure } from "@/server/domain/gh-failure";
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
 * GitHub の Issue を読み、ラベルを作り、コメントを書く。
 *
 * 認証は外の道具(`gh`)に任せる。どの操作も例外は投げず、できなければ失敗の種類か結果を返す。
 * 書くのは、ラベルを作る操作と、コメントを書く操作だけである。Issue の本文とラベルは、変えない。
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
}
