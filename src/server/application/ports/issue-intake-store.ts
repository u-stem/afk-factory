import type { IssueChanges } from "@/server/domain/issue-change";
import type {
  IssueDeclineReason,
  IssueDisposition,
} from "@/server/domain/issue-intake";
import type { NewWorkItem } from "@/server/domain/work-item";
import type {
  NewWorkItemImage,
  WorkItemImageFailure,
} from "@/server/domain/work-item-image";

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

/** 知らせの宛先の Issue。 */
type NoticeTarget = {
  /** Issue の ID(GraphQL のノードの ID)。コメントの宛先になる。 */
  readonly issueId: string;
  /** Issue のあるリポジトリと番号。ログに出す。 */
  readonly repository: string;
  readonly number: number;
  /** 足す文を GitHub から読んだ時刻か、断ると決めた時刻。古くなった知らせを、書かずに書き終えるために使う(`isNoticeExpired`)。 */
  readonly decidedAt: Date;
};

/**
 * Issue に知らせるコメントのうち、まだ書き終えていないもの。
 *
 * - `added`: 作業項目にしたことの知らせ。`workItemNumber` は、画面に出る、作業項目の通し番号である
 * - `declined`: ラベルを付けた本人に、作業項目にしなかった理由を知らせる。`reason` は、断った理由である
 */
export type PendingNotice =
  | (NoticeTarget & {
      readonly kind: "added";
      readonly workItemId: string;
      readonly workItemNumber: number;
    })
  | (NoticeTarget & {
      readonly kind: "declined";
      readonly reason: IssueDeclineReason;
    });

/** 着手していない、Issue から足した作業項目。Issue が閉じられたかを確かめる対象になる。 */
export type UnstartedIssueItem = {
  /** Issue の ID(GraphQL のノードの ID)。 */
  readonly issueId: string;
  /** Issue のあるリポジトリと番号。ログに出す。 */
  readonly repository: string;
  readonly number: number;
  readonly workItemId: string;
  /** 今の状態。中止に移すときの、元の状態になる。 */
  readonly status: "todo" | "on_hold";
};

/** 本文の編集とコメントの追加を見張る、Issue から足した作業項目。終わっていない項目だけである。 */
export type ChangeWatchItem = {
  /** Issue の ID(GraphQL のノードの ID)。 */
  readonly issueId: string;
  /** Issue のあるリポジトリと番号。ログに出す。 */
  readonly repository: string;
  readonly number: number;
  readonly workItemId: string;
  /** 見張りの起点。確認済みにしたときに、利用者が見た変化のいちばん新しい時刻へ進める。確認していなければ、作業項目にした文を GitHub から読んだ時刻。この時刻より後の変化だけを数える。 */
  readonly since: Date;
};

/** 確認済みにした結果。`cleared`: 消した。`kept`: 利用者が見ていない変化があり、消さなかった。`nothing`: 何も変えなかった。 */
export type AcknowledgeOutcome = "cleared" | "kept" | "nothing";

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
   * 知らせ終えた理由(`markNoticed`)は、書き換えない。
   *
   * @param issue 断った Issue。
   * @param decision 断った理由と、確かめたラベルの出来事の時刻と、決めた時刻。
   *   `notice` は、断った理由を、ラベルを付けた本人に知らせるか(`shouldNoticeDecline`)。
   */
  recordDeclined(
    issue: IssueLocation,
    decision: {
      readonly reason: IssueDeclineReason;
      readonly labeledAt: Date | null;
      readonly at: Date;
      readonly notice: boolean;
    },
  ): void;

  /**
   * Issue を作業項目にする。作業項目と、付ける画像と、記録を、1つのトランザクションで書く。
   *
   * 途中で止まっても、作業項目だけが残ることはない。同じ Issue から、作業項目が2つできない。
   * 記録がすでに作業項目にしたことを表していれば、何も書かずに `already_added` を返す。
   * 断った記録があれば、作業項目にした記録に書き換える。
   *
   * @param input 足す作業項目(状態と入口は決めてある)と、その元の Issue と、確かめたラベルの出来事の時刻。
   *   `at` は、足す文を GitHub から読んだ時刻。変化の見張りの起点になる(`ChangeWatchItem` の `since`)。
   *   `images` は付ける画像で、並びは付ける順。`imageFailures` は、取り込めなかった画像の、理由ごとの枚数。省くと、どちらもない。
   */
  addItem(input: {
    readonly item: NewWorkItem;
    readonly issue: IssueLocation;
    readonly labeledAt: Date;
    readonly at: Date;
    readonly images?: readonly NewWorkItemImage[];
    readonly imageFailures?: readonly WorkItemImageFailure[];
  }): AddIssueOutcome;

  /**
   * Issue に知らせるコメントのうち、まだ書き終えていないものを、古い順に返す。
   *
   * 次の2つである。
   * - 作業項目にした Issue のうち、知らせを書き終えていなくて、作業項目が消えていない(削除の印がなく、完全に消してもいない)もの
   * - 断った Issue のうち、断った理由を知らせると決めていて(`recordDeclined` の `notice`)、その理由を、まだ知らせ終えていないもの
   *
   * どちらも、Issue のリポジトリが、今も、生きているプロダクトに登録されているものだけである。GitHub の ID で見分ける。
   * 外したリポジトリと、消したプロダクトの Issue には、書かない。
   */
  listPendingNotices(): readonly PendingNotice[];

  /**
   * 知らせを書き終えたと記録する。書けたときと、書けたか分からないまま試し直さないと決めたときに呼ぶ。
   * 断った理由の知らせは、理由ごとに記録する。同じ理由は、1つの Issue に、二度は知らせない。
   * 記録するときに、断った理由が変わっていれば、記録しない。
   *
   * @param notice 書き終えた知らせ。
   * @param at 書き終えた時刻。
   */
  markNoticed(notice: PendingNotice, at: Date): void;

  /**
   * 知らせを、書かずに、もう試さないと記録する。古くなったときなど、書かないと決めたときに呼ぶ。
   *
   * 足したことの知らせは、書き終えたときと同じに記録する(`markNoticed`)。1回きりの知らせだからである。
   * 断った理由の知らせは、知らせる印(`recordDeclined` の `notice`)だけを下ろし、知らせ終えた理由は記録しない。
   * 理由は、書いていないので、ラベルを付け直して、また知らせると決めれば、知らせる。
   * 下ろすときに、断った理由が変わっていれば、下ろさない。
   *
   * @param notice 書かないと決めた知らせ。
   * @param at 決めた時刻。
   */
  markSkipped(notice: PendingNotice, at: Date): void;

  /**
   * 着手していない、Issue から足した作業項目を返す。
   *
   * 次のすべてを満たす項目である。
   * - 状態が、着手待ちか保留である
   * - 実行が1つもない。やり直して着手待ちに戻った項目は、前の実行が残るので、含めない
   * - 削除の印がない
   * - Issue のリポジトリが、今も、生きているプロダクトに登録されている。GitHub の ID で見分ける
   * - Issue が閉じられたための中止(`issue_closed`)を、まだ受けていない。中止をやり直した項目を、また中止にしないため
   */
  listUnstartedItems(): readonly UnstartedIssueItem[];

  /**
   * 作業項目が最後に中止へ移ったのが、元の Issue が閉じられたためかを答える。
   *
   * 履歴の、中止へ移った最後の行の理由が `issue_closed` のときに真である。
   * 利用者が中止した項目と、PR を閉じて中止になった項目は、偽である。中止になったことがない項目も偽である。
   *
   * @param workItemId 作業項目の ID。
   */
  wasCanceledForClosedIssue(workItemId: string): boolean;

  /**
   * 本文の編集とコメントの追加を見張る作業項目を返す。
   *
   * 次のすべてを満たす、Issue から足した項目である。
   * - 完了でも中止でもない
   * - 削除の印がない
   * - Issue のリポジトリが、今も、生きているプロダクトに登録されている。GitHub の ID で見分ける
   *
   * 並びは、作業項目の ID の順である。
   */
  listChangeWatchItems(): readonly ChangeWatchItem[];

  /**
   * 見つけた変化を、作業項目の Issue の記録に書く。前に書いた変化は、書き換える。
   *
   * 起点の後の変化を、回ごとに書き直すので、何度書いても同じになる。消えたコメントは、数から外れる。
   * 作業項目に結んだ Issue の記録がなければ、何も書かない。
   *
   * @param workItemId 作業項目の ID。
   * @param changes 起点の後に起きた変化。何も起きていなければ、前の変化を消す。
   */
  recordChanges(workItemId: string, changes: IssueChanges): void;

  /**
   * 知らせている変化を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 知らせている変化。ないか、Issue から足した項目でなければ null。
   */
  findChanges(workItemId: string): IssueChanges | null;

  /**
   * 知らせている変化を、作業項目ごとに、まとめて返す。一覧と人の出番が、項目を1つずつ読まずに使う。
   *
   * `findChanges` が返す変化のうち、終わっていない項目(完了でも中止でもない)で、削除の印がないものだけである。
   * 終わった項目は、詳細も知らせない(`pendingIssueChanges`)ので、読まない。
   * 並びは、作業項目の通し番号の順である。
   * 変化に、見張りの起点(`since`)を添える。確認済みにした時刻(なければ、足す文を GitHub から読んだ時刻)で、時刻だけで文を持たない。
   * 人の出番の `key` が使う。確認済みにするたびに進み、確認済みにするまでの間に変化が増えても動かない。
   *
   * @returns 作業項目の ID から、知らせている変化と起点への対応。なければ空。
   */
  listChanges(): ReadonlyMap<
    string,
    IssueChanges & {
      /** 見張りの起点。この時刻より後の変化だけを数えている。 */
      readonly since: Date;
    }
  >;

  /**
   * 利用者が見た変化までを、確認済みにする。
   *
   * 見張りの起点を、利用者が見た時刻(`seenAt`)に進める。ただし、見つけた変化のいちばん新しい時刻より先へは進めない。
   * 起点は、後ろへは戻さない。「今」にはしない。見つけてから確認済みにするまでの間に起きた変化を、取りこぼさないため。
   * 見つけた変化が、見た時刻より後のものを含むときは、見つけた変化を消さずに残す(`kept`)。
   * 利用者が見ていない変化を、一緒に確認済みにしないためである。残した変化は、次の回が、新しい起点から数え直す。
   * 見つけた変化がないときと、Issue から足した項目でないときは、何も変えない(`nothing`)。
   *
   * @param workItemId 作業項目の ID。
   * @param seenAt 利用者が見た変化の、いちばん新しい時刻(詳細の `issue.changes.latestAt`)。
   * @returns `cleared` は、見つけた変化を消したこと。`kept` は、見ていない変化があり、消さなかったこと。`nothing` は、何も変えなかったこと。
   */
  acknowledgeChanges(workItemId: string, seenAt: Date): AcknowledgeOutcome;
}
