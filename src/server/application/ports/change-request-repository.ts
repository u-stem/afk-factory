import type {
  ChangeRequest,
  ChangeRequestReplyKind,
  NewChangeRequestEntry,
} from "@/server/domain/change-request";

/** 依頼を出すときに決まる値。実行を始めていないので、`runId` と `withdrawnAt` は持たない。中身は、答えをまだ持たない。 */
export type NewChangeRequest = Pick<
  ChangeRequest,
  "id" | "workItemId" | "originRunId" | "requestedAt"
> & { readonly entries: readonly NewChangeRequestEntry[] };

/** 依頼の中身1件への答え。 */
export type EntryReply = {
  /** 答える中身の ID。 */
  readonly entryId: string;
  readonly kind: ChangeRequestReplyKind;
  readonly body: string;
};

/**
 * 依頼の中身を読まずに得る、1件の依頼の印。
 *
 * GitHub のコメントの受け取りが、回数を数えたり、持ち越すかを決めたりするのに使う。中身の本文は要らないので、読まない。
 */
export type ChangeRequestMark = {
  readonly id: string;
  /** 依頼が始めた実行の ID。実行を始めていなければ null。 */
  readonly runId: string | null;
  readonly withdrawn: boolean;
  /** GitHub のコメントだけの実行の連なりを切る中身(`resetsAutomatedStreak`: `screen` と `conflict`)を持つか。 */
  readonly hasHumanEntry: boolean;
  /**
   * その連なりに数える中身(`countsTowardAutomatedStreak`)を持つか。
   *
   * レビューの指摘だけの依頼は、持たない。連なりを数えるときに、数えず、切りもしない。
   */
  readonly countsTowardStreak: boolean;
  /** 落ちた CI の修正(`auto_ci`)を持つか。CI の失敗を直した回数を数えるのに使う。 */
  readonly hasCiEntry: boolean;
  /**
   * ほかの中身と並んだ、落ちた CI の修正に、直さないと答えたか(`decline`)。CI の失敗を直した回数に数えない。
   *
   * 落ちた CI の修正だけの依頼は、見送っても false である。その実行は、CI を直すためだけに動いたため。
   */
  readonly ciFixDeclined: boolean;
  /**
   * 中身のすべてが、持ち越しが飛ばす種別(`isSkippedForCarryOver`: `auto_conflict` と `auto_ci`)か。
   *
   * 人が足した中身も、GitHub のコメントも、レビューの指摘も、持たない依頼である。持ち越しが、前の依頼を探すときに飛ばす。
   */
  readonly skippedForCarryOver: boolean;
};

/**
 * ファクトリーが並べた衝突の解消の依頼の、前の結果(`lastAutomaticAttempt`)。
 *
 * `runId` は、依頼が始めた実行の ID。実行を始める前に、人が取り下げた依頼は null。
 * `requestedAt` は、依頼した時刻。取り下げた依頼の後に、ファクトリーが push したかを調べる起点になる。
 */
export type AutomaticAttempt = {
  readonly runId: string | null;
  readonly requestedAt: Date;
};

/**
 * `appendToQueued` の結果。
 *
 * - `appended`: 足した
 * - `none`: 並んでいる依頼がないか、足す中身がなかった
 * - `full`: 足すと、1つの依頼の中身の数の上限を超える
 */
export type AppendResult = "appended" | "none" | "full";

/**
 * 修正依頼の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 * 中身のない依頼の行も、正しくない行として扱う。
 */
export interface ChangeRequestRepository {
  /**
   * 依頼を、中身と一緒に追加する。実行を始めておらず、取り下げてもいない依頼として書く。
   *
   * 依頼と中身は、1つのトランザクションで書く。中身の並び順は、渡した順に 0 から振る。
   * 中身がない依頼は、書かずに例外を投げる。
   */
  add(request: NewChangeRequest): void;

  /**
   * タスクの、並んでいる依頼の末尾に、中身を足す。足せなければ、何も書かない。
   *
   * 確かめと書き込みは、1つのトランザクションで行う。実行を始めた依頼の中身は、変えない。
   * 並び順は、今の最後の次から、渡した順に振る。
   *
   * @param workItemId タスクの ID。
   * @param entries 足す中身。空なら何も書かず `none` を返す。
   * @param maxEntries 1つの依頼が持てる中身の数。今ある数に足すと超えるときは、足さない。
   * @returns 足したら `appended`。並んでいる依頼がないか、足す中身がなければ `none`。超えるなら `full`。
   */
  appendToQueued(
    workItemId: string,
    entries: readonly NewChangeRequestEntry[],
    maxEntries: number,
  ): AppendResult;

  /**
   * タスクの、実行を始めていない、取り下げていない依頼を返す。なければ `undefined` を返す。
   *
   * 並んでいる依頼は、タスクごとに1件までである。DB の一意の制約が、2件目の追加を断る。
   */
  findQueued(workItemId: string): ChangeRequest | undefined;

  /**
   * 実行を始めた依頼を、その実行の ID で返す。
   *
   * 修正の実行が、何を頼まれたかを読むのに使う。
   *
   * @param runId 修正の実行の ID。
   * @returns 依頼。その実行を始めた依頼がなければ `undefined`。
   */
  findByRunId(runId: string): ChangeRequest | undefined;

  /**
   * すべてのタスクの、実行を始めていない、取り下げていない依頼を、依頼した時刻の古い順に返す。
   *
   * 依頼した時刻が同じなら、ID の順にする。実行を始めるかどうかは、呼ぶ側がタスクの状態から決める。
   */
  listQueued(): readonly ChangeRequest[];

  /**
   * 依頼の中身への答えを、まとめて書く。
   *
   * すべてを1つのトランザクションで書く。途中で止まっても、一部の中身だけが答えを持つ状態にならない。
   * すでに答えを持つ中身は、上書きする。
   *
   * @param replies 答える中身の ID と、答え。
   * @param at 答えを書いた時刻。
   */
  recordReplies(replies: readonly EntryReply[], at: Date): void;

  /**
   * 依頼の中身への答えを、まとめて消し、まだ答えていない状態に戻す。
   *
   * 準備をやり直した実行が、前の準備の書いた答えを取り消すのに使う。答えのない中身は、そのままにする。
   *
   * @param entryIds 答えを消す中身の ID。
   */
  clearReplies(entryIds: readonly string[]): void;

  /**
   * タスクの、実行を始めた依頼を返す。取り下げた依頼も含む。状況のタブが、実行ごとの依頼を読むのに使う。
   *
   * 順は、依頼した時刻の新しい順。時刻が同じなら、ID の大きい順にする。
   */
  listStartedByWorkItem(workItemId: string): readonly ChangeRequest[];

  /**
   * タスクの、1つの PR への依頼すべての印を返す。実行を始めた依頼、並んでいる依頼、取り下げた依頼を含む。
   *
   * 中身は読まない。順は、依頼した時刻の新しい順。時刻が同じなら、ID の大きい順にする。
   *
   * @param workItemId タスクの ID。
   * @param originRunId PR を作った実行の ID。ほかの PR への依頼は含めない。
   */
  listMarksByPullRequest(
    workItemId: string,
    originRunId: string,
  ): readonly ChangeRequestMark[];

  /**
   * 1つの PR への、ファクトリーが並べた衝突の解消の依頼(`auto_conflict`)のうち、一番新しい依頼の結果を返す。
   *
   * ファクトリーが次に並べてよいかを決める、前の結果を読むのに使う。中身は読まない。
   * 数えるのは、次の2つである。順は、依頼した時刻の新しい順で、同じなら ID の大きい順。
   * - 実行を始めた依頼で、`auto_conflict` の中身を持つもの。取り下げた後のものも含む
   * - 実行を始める前に取り下げた依頼で、衝突の解消の中身(`conflict`、`delegated_conflict`、`auto_conflict`)を持つもの。ほかの中身の有無によらない。取り下げは、頼まないという意思である
   * 並んでいる依頼は、まだ結果がないので数えない。
   *
   * @param originRunId PR を作った実行の ID。ほかの PR への依頼は含めない。
   * @returns 実行を始めた依頼は、その実行の ID(`runId`)と、依頼した時刻。取り下げた依頼は、`runId` が null。なければ `undefined`。
   */
  lastAutomaticAttempt(originRunId: string): AutomaticAttempt | undefined;

  /**
   * タスクの、並んでいる依頼の中の衝突の解消を、頼んだ中身に替える。替える種別は、`conflictKindsReplacedBy` が決める(ファクトリーが並べた `auto_conflict` と、人が頼むときは `delegated_conflict`)。
   *
   * 種別と文だけを書き換え、ID と並び順は変えない。
   * 持ち越す中身があれば、その依頼の先頭に足し、今ある中身は、その後ろに続ける。
   * 替えるのも足すのも、1つのトランザクションで行うので、途中の状態は読まれない。
   * 実行を始めた依頼と、取り下げた依頼は、替えない。
   *
   * @param workItemId タスクの ID。
   * @param entry 替える先の種別(`conflict` か `delegated_conflict`)と、決まった文。
   * @param carried 依頼の先頭に足す、持ち越した中身。ない(空)ときは、何も足さない。
   * @returns 1件以上を替えたら true。並んでいる依頼がないか、替える中身がなければ false(このときは何も足さない)。
   */
  convertQueuedAutoEntries(
    workItemId: string,
    entry: {
      readonly kind: "conflict" | "delegated_conflict";
      readonly body: string;
    },
    carried: readonly NewChangeRequestEntry[],
  ): boolean;

  /**
   * タスクの、実行を始めていない、取り下げていない依頼を、取り下げる。
   *
   * 確かめと書き込みは、1つの文で行う。実行を始めた依頼を、取り下げないため。
   *
   * @param workItemId タスクの ID。
   * @param at 取り下げた時刻。
   * @returns 取り下げたら true。取り下げる依頼がなければ false。
   */
  withdrawQueued(workItemId: string, at: Date): boolean;
}
