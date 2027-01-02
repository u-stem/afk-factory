import type { ReadAudit } from "@/server/application/ports/agent-runner";
import type { ChangeRequestReplyKind } from "@/server/domain/change-request";
import type { ReviewDraft } from "@/server/domain/factory-settings";
import type { FixConsentFacts } from "@/server/domain/finding-fix-rereview";
import type {
  ReviewChanges,
  ReviewMode,
  ReviewReads,
  ReviewReport,
  ReviewTrigger,
} from "@/server/domain/pull-request-review";

/** レビューの実行が、コードを動かしたか、動かさなかったかの事実。報告に書く。 */
export type ReviewExecution = {
  /** コードを動かして確かめ始めたか。 */
  readonly executed: boolean;
  /** コードを動かすつもりだったが、動かさなかった理由。動かさなかったことがなければ null。 */
  readonly stopReason: string | null;
};

/**
 * 再レビューのきっかけになった、ファクトリーの指摘への返信。
 *
 * 本文は、見えない文字と描画されない HTML を除き、決まった長さに切ってある。信頼しない文なので、エージェントに渡すときは、区切りに入れる。
 */
export type ReviewReply = {
  /** 返信の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  /** 返信があるスレッドの、最初のコメント(ファクトリーが書いた指摘)の ID。 */
  readonly reviewCommentId: string;
  /** 書いた人の GitHub のログイン名。 */
  readonly authorLogin: string | null;
  /** 書いたのが、ログインしているユーザーか。 */
  readonly authorIsViewer: boolean;
  readonly body: string;
  /** 返信があるスレッドの、ファイルのパスと行。GitHub が返した値のまま持つ。パスは、リポジトリ由来の文である。読めなかったときは null。 */
  readonly path: string | null;
  readonly line: number | null;
  /** 返信を書いた時刻。 */
  readonly createdAt: Date;
};

/**
 * 修正の実行が、前のレビューの指摘1件に返した答え。
 *
 * 本文は、エージェントが書いた文で、PR の文を含みうる。信頼しない文なので、エージェントに渡すときは、区切りに入れる。
 */
export type FindingAnswer = {
  readonly kind: ChangeRequestReplyKind;
  readonly body: string;
};

/** 前のレビュー。再レビューの頼みに、前の指摘を添えるために読む。 */
export type PreviousReview = {
  /** 前のレビューの記録の ID(`PullRequestReviewRecord.id`)。再レビューが前の指摘ごとの結果を残すとき、どのレビューの指摘かを示す。 */
  readonly reviewId: string;
  /** 前のレビューがレビューした、PR の先頭のコミット。 */
  readonly headSha: string;
  /**
   * 前のレビューの準備のときに決めた、PR の変更の範囲。決められなかったときと、記録を読めないときは null。
   *
   * 修正の後の再レビューに渡す、変わったファイルの一覧を絞る材料の1つである(`readChangedFiles`)。
   */
  readonly changes: ReviewChanges | null;
  readonly report: ReviewReport;
  /**
   * 修正の実行が、前のレビューの指摘に返した答え。キーは、報告の中での指摘の位置(0 から数える)。
   *
   * 読むのは、きっかけが `fix` の再レビューだけで、ほかのきっかけは空である。答えを返していない指摘は、キーを持たない。
   * 同じ指摘を、修正の実行が2回以上運んだとき(失敗した実行の指摘の持ち越し)は、最も新しい答えを持つ。
   */
  readonly answers: ReadonlyMap<number, FindingAnswer>;
  /**
   * 結果の文に、ほかの人が書いた文が混ざっていないと言えるか。
   *
   * 同じ PR の、ラベルで始めたレビューから、この前のレビューまでの、すべてのレビューで、PR がコードを動かすことを許していて、ほかの人の返信を受けていなければ真である。
   * PR が読むだけしか許さない実行は、PR のすべての文を読むので、結果にほかの人の文が混ざりうる。ほかの人の返信を受けた実行も、同じである。
   * 元の依頼(`OriginRequest`)は数えない。Issue から足したタスクの説明は、ほかの人が書いた文のことがあり、真でも、結果に混ざりうる。
   * 同じ説明を、実装の実行が、すでにコードを動かす道具と一緒に受け取っているためである。
   * 偽の結果は、PR がコードを動かすことを許す再レビューに、文として渡さない。
   */
  readonly trusted: boolean;
  /**
   * 前のレビューが、動かしてよいと判断し、コードを動かし始め、動かさない理由を書かなかったか。
   *
   * 実行の記録の `executed` が真で、動かさなかった理由(`stopReason`)がないときに真である。
   * 記録は、`setup` を流し終えて動かし始めたときに書く。動かし終えたことまでは表さない。動かし始めた後に、理由を書かずに止まった実行も、真になる。
   * 修正の後の再レビューが、動かしてよいかを、前の先頭からの差分だけで判断してよいかを決める材料の1つである(`fixDiffBase`)。
   */
  readonly ranCode: boolean;
};

/**
 * 実行の、再レビューとしての文脈。
 *
 * `trigger` は、実行のきっかけ。記録がある実行は記録の値、まだない実行は、受け取り待ちの再レビュー(なければ `label`)である。
 * `replies` は、`reply` の実行のきっかけになった返信を、書いた古い順に並べたもの。ほかのきっかけは空。
 * `previous` は、同じ PR の、前のレビューのうち、報告を読み戻せて、後の実行に渡してよい新しいもの(`findRereview`)。なければ null。`fix` の実行は、前のレビューの指摘への、修正の実行の答えも持つ(`PreviousReview.answers`)。
 * `fix` は、`fix` の実行だけが持つ。前のレビューの指摘を運んで push した修正の実行から読んだ、コードを動かしてよいかを決める材料(`fixConsentedHead`)。引けなければ null。省いたときも、同意を延ばさない。
 */
export type RereviewContext = {
  readonly trigger: ReviewTrigger;
  readonly replies: readonly ReviewReply[];
  readonly previous: PreviousReview | null;
  readonly fix?: FixConsentFacts | null | undefined;
};

/**
 * 再レビューの頼みが、エージェントに見せた、前のレビューの結果。
 *
 * 頼みを作るときに1回だけ決めて、実行の記録に残す。報告は、これを読む。報告を書くときに、前のレビューを探し直すと、その間に増えた報告や答えで、見せたものと違うものを指しうるため。
 */
export type HandedPrevious = {
  /** 前のレビューの記録の ID(`PreviousReview.reviewId`)。 */
  readonly reviewId: string;
  /** 前のレビューの指摘のうち、先頭から、エージェントに見せた件数。 */
  readonly shown: number;
};

/** レビューの実行1回の記録。 */
export type PullRequestReviewRecord = ReviewExecution & {
  readonly id: string;
  /** レビューした PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  readonly runId: string;
  /** レビューした PR の先頭のコミット。 */
  readonly headSha: string;
  /** 準備のときに読んだ、ログインしているユーザーの GitHub のログイン名。 */
  readonly viewerLogin: string;
  /** 指示と拡張を読んだ、既定のブランチの先頭のコミット。 */
  readonly configSha: string;
  /** この実行の方式。 */
  readonly mode: ReviewMode;
  /** PR が許す方式。読むだけなら、結果にほかの人の文が混ざりうる。選んだモデルで、リポジトリのコードを動かせなかっただけなら、方式と違う。 */
  readonly allowedMode: ReviewMode;
  readonly trigger: ReviewTrigger;
  /** 準備のときに読んだ、レビューの投稿方法の設定。投稿のときの設定と比べて、厳しい方に合わせる。 */
  readonly draftPolicy: ReviewDraft;
  /** 頼みが見せた、前のレビューの結果。見せていない実行と、頼みを作る前の実行は null。 */
  readonly previous: HandedPrevious | null;
  /** 読むだけの起動が、作業のフォルダの中だけを読んだかの確かめ。レビューの結果を GitHub に書く前の関所が読む。 */
  readonly reads: ReviewReads;
  /** 準備のときに手元の複製で決めた、PR の変更の範囲。決められなかったときと、準備で書く前は null。 */
  readonly changes: ReviewChanges | null;
  /** ファクトリーが、エージェントに差分を終わりまで返したファイル。`changes` のファイルだけを、初めて返した順に持つ。 */
  readonly diffRead: readonly string[];
  readonly createdAt: Date;
};

/**
 * レビューの実行ごとの記録の保存先。
 *
 * 実行1回につき、1行までである。
 */
export interface PullRequestReviewStore {
  /**
   * 実行の記録を書く。コードは、まだ動かしていないことにする。
   *
   * 同じ実行の記録があれば、新しい値に書き換える。準備の途中で止まった実行が、準備からやり直すときに、PR の先頭が進んでいることがあるため。
   * 同じトランザクションで、PR の受け取り待ちの再レビューを消す。きっかけが `reply` なら、まだ結んでいない返信を、この記録に結ぶ。
   * 読んだ場所の確かめ(`reads`)は、書き換えない。準備からやり直す実行は、まだ読んでいない。
   * 見せた前のレビューの結果(`previous`)は、消す。頼みは、準備の後に、作り直す。
   * 変更の範囲(`changes`)と、差分を返したファイル(`diffRead`)も、消す。準備からやり直す実行は、先頭が進んでいることがあるため。範囲は、続けて `recordChanges` で書く。
   *
   * @param review 書く記録。
   */
  record(
    review: Omit<
      PullRequestReviewRecord,
      keyof ReviewExecution | "reads" | "previous" | "changes" | "diffRead"
    >,
  ): void;

  /**
   * 実行の方式を、書き換える。
   *
   * 読み始める前に止まった実行を再開したときに、レビューのモデルが変わっていれば、方式も変わるために使う。
   *
   * @param runId 実行の ID。
   * @param mode 新しい方式。
   */
  changeMode(runId: string, mode: ReviewMode): void;

  /**
   * 準備のときに決めた、PR の変更の範囲を、実行の記録に書く。
   *
   * @param runId 実行の ID。
   * @param changes 変更の範囲。決められなかったときは null。
   */
  recordChanges(runId: string, changes: ReviewChanges | null): void;

  /**
   * エージェントに差分を終わりまで返したファイルを、実行の記録に足す。
   *
   * 変更の範囲(`changes`)にないファイルと、もう足したファイルは、足さない。範囲がなければ、何も足さない。
   *
   * @param runId 実行の ID。
   * @param files 差分を終わりまで返したファイルのパス。
   */
  markDiffRead(runId: string, files: readonly string[]): void;

  /**
   * 実行の記録を返す。
   *
   * 値の方式が正しくなければ、実行の ID を付けた例外を投げる。
   *
   * @param runId 実行の ID。
   * @returns 記録。なければ undefined。
   */
  findByRunId(runId: string): PullRequestReviewRecord | undefined;

  /**
   * 実行の、再レビューとしての文脈を返す。
   *
   * 記録がある実行(準備からやり直す実行と、再開した実行)は、記録に結んだ返信を返す。
   * 記録がまだない実行は、PR の、受け取り待ちの再レビュー(`github_pull_requests.rereview_trigger`)と、まだ結んでいない返信を返す。
   * 受け取り待ちがなければ、きっかけは `label` で、返信はない。
   * 前のレビューは、この実行の記録より前の記録(記録がなければ、すべて)のうち、報告を読み戻せる最も新しいものである。
   * 読むだけのレビューで、作業のフォルダの中だけを読んだと言えないもの(`unconfinedReads`)は、選ばない。その報告の文は、後の実行に渡さない。
   *
   * @param runId 実行の ID。
   * @param pullRequestId PR の ID(GraphQL のノードの ID)。
   */
  findRereview(runId: string, pullRequestId: string): RereviewContext;

  /**
   * コードを動かしたか、動かさなかった理由を、実行の記録に書く。
   *
   * 一時停止から再開した実行が、報告に書く事実を読み直すために使う。
   *
   * @param runId 実行の ID。
   * @param execution 書く事実。
   */
  settle(runId: string, execution: ReviewExecution): void;

  /**
   * 頼みが、エージェントに見せた、前のレビューの結果を、実行の記録に書く。
   *
   * 頼みを作るたびに書く。前のレビューの結果を見せないときは null で、前に書いた値を消す。
   * 一時停止から再開した実行が、セッションなしで頼みを作り直したときは、新しい頼みと一緒に、値を書き換える。
   * 報告は、この値を読む。前のレビューと件数を、報告を書くときに探し直さないためである。
   *
   * @param runId 実行の ID。
   * @param previous 見せた前のレビューの ID と件数。見せていなければ null。
   */
  recordPrevious(runId: string, previous: HandedPrevious | null): void;

  /**
   * 読むだけの起動を始めたことを、実行の記録に書く。
   *
   * 起動の確かめ(`endReads`)が届く前に、サーバーが止まっても、始めたことが残る。残った実行は、作業のフォルダの中だけを読んだとは言えない。
   *
   * @param runId 実行の ID。
   */
  beginReads(runId: string): void;

  /**
   * 読むだけの起動の確かめを、実行の記録に足す。
   *
   * 確かめがない(読んだ場所を数えられなかった)起動は、何も足さない。始めた数と合わないままになり、確かめられなかったものとして扱う。
   *
   * @param runId 実行の ID。
   * @param audit 起動が返した、読んだ場所の確かめ。
   */
  endReads(runId: string, audit: ReadAudit | undefined): void;
}
