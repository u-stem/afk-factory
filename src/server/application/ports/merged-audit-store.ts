import type {
  AuditCandidate,
  AuditEvidence,
  AuditReason,
} from "@/server/domain/merged-audit";
import type { NewWorkItem } from "@/server/domain/work-item";

/** 足す監査が見直す、マージされた PR。 */
type NewAudit = {
  /** PR を作った実行。 */
  readonly runId: string;
  /** 見直すマージのコミット。 */
  readonly mergeCommitSha: string;
  /** 足す理由と、掛ける上限。足してよいかを決める(`mayAudit`)。 */
  readonly reason: AuditReason;
};

/**
 * 1つの実行の PR を、監査してよいかの答え。
 *
 * - `candidate`: マージされた PR で、まだ監査していない
 * - `audited`: もう監査を足してある。`workItemId` は、その監査の作業項目。削除の印があっても、足したものとして数える
 * - `not_merged`: マージされて完了した PR ではない(実行がない、マージを取り込んでいない、項目がマージの CI を待っているか完了でない、マージのコミットか PR の番号がない)
 */
export type AuditLookup =
  | { readonly kind: "candidate"; readonly candidate: AuditCandidate }
  | { readonly kind: "audited"; readonly workItemId: string }
  | { readonly kind: "not_merged" };

/** 監査が見直した PR と、それを作った作業項目。 */
export type Audited = {
  /** PR を作った作業項目の ID。 */
  readonly workItemId: string;
  /** 見直した PR。URL を読めていなければ null。 */
  readonly pullRequest: {
    /** リポジトリの正式な表記(`owner/name`)。 */
    readonly repository: string;
    readonly number: number;
    readonly url: string;
  } | null;
};

/**
 * 監査(追加元が `audit` の作業項目)の、見直す PR の記録の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 * 記録が持つのは、足した事実だけである。監査の結果は、調査の実行の報告に残る。
 */
export interface MergedAuditStore {
  /**
   * 監査の対象にできる、マージされた PR を返す。
   *
   * 次をすべて満たす PR を、PR を作った実行ごとに返す。
   * - マージのコミットと PR の番号を持つ
   * - 状態の履歴に、理由 `pr_merged` の行があり、その時刻が `sinceMs` 以後である
   * - その実行の監査を、まだ足していない。足した監査の作業項目に、削除の印があっても、足したものとして数える
   *
   * 作業項目の種別は問わない。削除の印のある項目の PR も含める。
   * 危険度は、PR を作った実行と、その PR への修正の実行の、記録のあるもののうち、いちばん高いものである(`highestRisk`)。
   * 読み戻せない危険度は、記録がないものとして扱う。
   * 並びは決めない。選ぶのは domain である(`chooseAudit`)。
   *
   * @param sinceMs この時刻(UTC のミリ秒)以後にマージを取り込んだものだけを返す。
   */
  listCandidates(sinceMs: number): readonly AuditCandidate[];

  /**
   * 1つの実行の PR を、監査してよいかを答える。人が頼んだ監査(`manual`)と、画面が頼めるかを決めるのに使う。
   *
   * 見直す条件は `listCandidates` と同じで、期間(`sinceMs`)は問わない。危険度も同じ決まりで読む。
   * 作業項目の削除の印は見ない。呼ぶ側が決める。
   *
   * @param runId PR を作った実行の ID。
   */
  findCandidate(runId: string): AuditLookup;

  /**
   * 監査が見直した PR と、それを作った作業項目を返す。監査の詳細の「PR」と「元の項目」に使う。
   *
   * 監査の記録の、見直した実行の PR と項目である。
   * 作業項目の削除の印は見ない。呼ぶ側が決める。
   *
   * @param auditWorkItemId 監査の作業項目の ID。
   * @returns PR と項目。監査の記録がないか、その実行がもうなければ undefined。
   */
  findAudited(auditWorkItemId: string): Audited | undefined;

  /**
   * 監査が見直すマージのコミットを返す。監査の頼みに足す材料を、差分から集めるのに使う。
   *
   * @param auditWorkItemId 監査の作業項目の ID。
   * @returns マージのコミットの SHA。監査の記録がなければ undefined。
   */
  findAuditedMergeCommit(auditWorkItemId: string): string | undefined;

  /**
   * 監査の頼みに添える、ファクトリーの記録を返す。
   *
   * レビューの指摘の中身は、この PR を読んだレビューの実行の報告から読む。
   * 扱いは、記録から分かる範囲だけを付ける。渡すかの判断の記録がなければ「記録にない」とし、修正の実行の答えがなければ答えを持たない。
   * 読み戻せない報告は、指摘を載せず、数だけを返す。
   * 読むだけのレビューで、作業のフォルダの中だけを読んだと言えないもの(`unconfinedReads`)の報告も、指摘を載せず、数だけを返す。
   *
   * @param candidate `listCandidates` が返した PR。
   * @returns 記録。PR を作った作業項目が、もう完全に消えていれば undefined。
   */
  readEvidence(candidate: AuditCandidate): AuditEvidence | undefined;

  /**
   * 抜き取りの監査(足した理由が `sample`)のうち、ある時刻より後に足したものを数える。
   *
   * 時計が戻って、足した時刻が今より先になったものも数える。
   * 危険度が高い PR の監査(`high_risk`)と、人が頼んだ監査(`manual`)は、含めない。抜き取りの1日の数に入れないため。
   * 完全に消した作業項目の監査は、含めない。
   * 足した理由が、決めた値(`AUDIT_BASES`)にない行があれば、行の ID を付けた例外を投げる。
   *
   * @param sinceMs この時刻(UTC のミリ秒)より後に足したものだけを数える。ちょうどその時刻のものは、数えない。
   */
  countSampledAfter(sinceMs: number): number;

  /**
   * 監査を足す。作業項目と、見直す PR の記録を、1つのトランザクションで書く。
   *
   * 途中で止まっても、記録のない監査の項目が残らない。
   * 記録の `createdAt` は、作業項目の登録日時と同じにする。
   *
   * 書く前に、同じトランザクションの中で、足してよいかを読み直す。
   * - その実行の監査を、まだ足していない。足していれば、足す理由を問わず足さない
   * - 終わっていない監査の数と、1日の間に足した抜き取りの数が、足す理由と上限(`audit.reason`)に照らして足してよい(`mayAudit`)。作業項目の登録日時を今として確かめる
   *
   * 読んでから書くまでの間に、別の書き込みが入っても、上限を超えず、同じ PR の監査も2つにならない。
   *
   * @param input 足す作業項目(状態と入口は決めてある)と、見直す PR。
   * @returns 足したか。足してはいけない状態に変わっていたときは、何も書かずに false。
   */
  add(input: { readonly item: NewWorkItem; readonly audit: NewAudit }): boolean;
}
