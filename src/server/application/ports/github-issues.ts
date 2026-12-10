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
 * GitHub の Issue を読み、ラベルを作る。
 *
 * 認証は外の道具(`gh`)に任せる。どの操作も例外は投げず、できなければ失敗の種類を返す。
 * 書くのは、ラベルを作る操作だけである。Issue には何も書かない。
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
}
