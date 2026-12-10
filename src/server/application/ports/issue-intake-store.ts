import type {
  IssueDeclineReason,
  IssueDisposition,
} from "@/server/domain/issue-intake";
import type { NewWorkItem } from "@/server/domain/work-item";

/** 扱いを決めた Issue の記録。 */
export type IssueRecord = {
  readonly disposition: IssueDisposition;
  /** 断った理由。作業項目にした Issue は null。 */
  readonly declineReason: IssueDeclineReason | null;
  /** 確かめたラベルの出来事の時刻。出来事が読めなかったときは null。 */
  readonly labeledAt: Date | null;
  /** 作業項目にした Issue の、作業項目の ID。断った Issue と、作業項目を完全に消した後は null。 */
  readonly workItemId: string | null;
};

/** 記録する Issue の場所。リポジトリの名前と ID は、GitHub が読んだときに返した値である。 */
export type IssueLocation = {
  /** Issue の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  /** リポジトリの、GitHub が返した正式な表記(`owner/name`)。 */
  readonly repository: string;
  /** リポジトリの GitHub の ID(GraphQL のノードの ID)。 */
  readonly repositoryId: string;
  readonly number: number;
  readonly url: string;
};

/**
 * Issue を作業項目にした結果。
 *
 * - `added`: 作業項目と記録を書いた
 * - `already_added`: 記録が、すでに作業項目にしたことを表していたので、何も書かなかった
 */
type AddIssueOutcome = "added" | "already_added";

/**
 * Issue の扱いの保存先。
 *
 * Issue 1つに、記録は1行までである。作業項目にした Issue(`added`)の記録は、書き換えない。
 */
export interface IssueIntakeStore {
  /**
   * 記録を、Issue の ID で引く。記録のない Issue は含めない。
   *
   * @param ids Issue の ID。
   */
  findRecords(ids: readonly string[]): ReadonlyMap<string, IssueRecord>;

  /**
   * 作業項目の元になった Issue を返す。
   *
   * 作業項目を完全に消した後や、Issue から足した項目でなければ、記録は結ばれていないので、undefined を返す。
   *
   * @param workItemId 作業項目の ID。
   */
  findByWorkItem(workItemId: string): IssueLocation | undefined;

  /**
   * Issue を断ったと記録する。
   *
   * 記録がなければ足す。断った記録があれば、新しい値に書き換える。作業項目にした記録は、書き換えない。
   *
   * @param issue 断った Issue。
   * @param decision 断った理由と、確かめたラベルの出来事の時刻と、決めた時刻。
   */
  recordDeclined(
    issue: IssueLocation,
    decision: {
      readonly reason: IssueDeclineReason;
      readonly labeledAt: Date | null;
      readonly at: Date;
    },
  ): void;

  /**
   * Issue を作業項目にする。作業項目と記録を、1つのトランザクションで書く。
   *
   * 途中で止まっても、作業項目だけが残ることはない。同じ Issue から、作業項目が2つできない。
   * 記録がすでに作業項目にしたことを表していれば、何も書かずに `already_added` を返す。
   * 断った記録があれば、作業項目にした記録に書き換える。
   *
   * @param input 足す作業項目(状態と入口は決めてある)と、その元の Issue と、確かめたラベルの出来事の時刻と、決めた時刻。
   */
  addItem(input: {
    readonly item: NewWorkItem;
    readonly issue: IssueLocation;
    readonly labeledAt: Date;
    readonly at: Date;
  }): AddIssueOutcome;
}
